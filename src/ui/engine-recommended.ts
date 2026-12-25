// Recommended values through the engine: only the keys a person picked are written, in one write together with what is
// needed to put them back.

import type { AppConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { fixedSetting } from "../core/custom-setup.ts";
import { getPointer } from "../core/fsutil.ts";
import { gbrainModel } from "../core/llm.ts";
import { newRecommendations, recommendationTable, tableKeyOf, type RecommendationTable, type RecommendedKey, type RecommendedValue } from "../core/recommended.ts";
import { inspectBrain } from "../core/brain.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import type { RecommendedView, RecommendedViewMethods } from "./types-recommended.ts";

/** What one apply changed; `provider` only for the model, which means nothing under another provider. */
interface Change {
  from: RecommendedValue;
  to: RecommendedValue;
  provider?: string | null;
}
type ChangeRecord = Partial<Record<RecommendedKey, Change>>;
type Values = Partial<Record<RecommendedKey, RecommendedValue>>;
type Patch = Record<string, Record<string, RecommendedValue>>;

/** Stored JSON > object; anything unreadable counts as nothing stored. */
function parsed<T>(text: string | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    // A hand-edited value: start over instead of failing the Settings screen
    return null;
  }
}

/**
 * "recall.limit": 8 > { recall: { limit: 8 } }. A new model takes chat and expansion model along only where they still
 * follow the old one; a model set for them on purpose stays.
 */
function settingsPatch(config: AppConfig, stateDir: string, values: Values): Patch {
  const patch: Patch = {};
  for (const [key, value] of Object.entries(values)) {
    const [group, name] = key.split(".") as [string, string];
    patch[group] = { ...patch[group], [name]: value };
  }
  if (values["ai.model"] !== undefined) {
    const derived = gbrainModel(config);
    const next = gbrainModel({ ...config, ai: { ...config.ai, model: String(values["ai.model"]) } });
    for (const follower of ["chatModel", "expansionModel"] as const) {
      if (next && config.ai[follower] === derived && !fixedSetting(stateDir, `ai.${follower}`)) patch.ai![follower] = next;
    }
  }
  return patch;
}

/** The changes that can still be put back: the value is the applied one (same provider for a model) and not fixed now. */
function revertible(config: AppConfig, stateDir: string, record: ChangeRecord): Values {
  const values: Values = {};
  for (const [key, change] of Object.entries(record) as [RecommendedKey, Change][]) {
    const isSame = getPointer(config, key.split(".")) === change.to && (key !== "ai.model" || change.provider === config.ai.provider);
    if (isSame && !fixedSetting(stateDir, key)) values[key] = change.from;
  }
  return values;
}

export function recommendedMethods(ctx: Ctx, calls: EngineCalls): RecommendedViewMethods {
  const { stateDir } = ctx;

  const readRecord = (config: AppConfig): ChangeRecord => parsed<ChangeRecord>(config.features.recommendedBefore) ?? {};

  /** The pending recommendations; a first look only remembers what this version recommends. */
  async function pending() {
    const config = await calls.getConfig();
    const stored = parsed<RecommendationTable>(config.features.recommendedBaseline);
    const { items, baseline } = newRecommendations(config, stateDir, stored ?? recommendationTable());
    if (JSON.stringify(baseline) !== JSON.stringify(stored)) await calls.putConfig({ features: { recommendedBaseline: JSON.stringify(baseline) } });
    return { config, items, baseline };
  }

  async function view(): Promise<RecommendedView> {
    const { config, items } = await pending();
    return { items, canUndo: Object.keys(revertible(config, stateDir, readRecord(config))).length > 0 };
  }

  /** One write; a changed model is then handed to gbrain as the AI settings save does. */
  async function write(patch: Record<string, unknown>, isModelChanged: boolean): Promise<void> {
    await calls.putConfig(patch);
    if (!isModelChanged || !inspectBrain(ctx).initialized) return;
    const applied = await calls.callRaw("POST", "/setup/apply", {});
    if (!applied.ok && applied.code !== "up_to_date") throw new EngineCallError(applied.code, applied.error?.message ?? applied.code);
  }

  return {
    getRecommended: view,

    async applyRecommended(keys) {
      const { config, items, baseline } = await pending();
      const picked = items.filter((item) => keys.includes(item.key));
      if (!picked.length) return view();
      const record = readRecord(config);
      for (const item of picked) {
        const earlier = record[item.key];
        // Pressed twice without a change of one's own: the way back stays the first value
        const from = earlier && earlier.to === item.current ? earlier.from : item.current;
        record[item.key] = { from, to: item.recommended, ...(item.key === "ai.model" ? { provider: config.ai.provider } : {}) };
        baseline[tableKeyOf(config, item.key)] = item.recommended;
      }
      const values: Values = Object.fromEntries(picked.map((item) => [item.key, item.recommended]));
      await write({ ...settingsPatch(config, stateDir, values), features: { recommendedBaseline: JSON.stringify(baseline), recommendedBefore: JSON.stringify(record) } }, values["ai.model"] !== undefined);
      return view();
    },

    async undoRecommended() {
      const config = await calls.getConfig();
      const values = revertible(config, stateDir, readRecord(config));
      await write({ ...settingsPatch(config, stateDir, values), features: { recommendedBefore: "" } }, values["ai.model"] !== undefined);
      return view();
    },

    async forgetRecommendedUndo() {
      await calls.putConfig({ features: { recommendedBefore: "" } });
      return view();
    },

    async dismissRecommended() {
      await calls.putConfig({ features: { recommendedBaseline: JSON.stringify(recommendationTable()) } });
      return view();
    },
  };
}
