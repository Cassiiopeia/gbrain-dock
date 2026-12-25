// Recommended values through the engine: only the keys a person picked are written, and the earlier values are kept.

import type { AppConfig } from "../core/config.ts";
import { getPointer } from "../core/fsutil.ts";
import { recommendationRevision, recommendedItems, type RecommendedKey, type RecommendedValue } from "../core/recommended.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { LlmForm } from "./types.ts";
import type { RecommendedView, RecommendedViewMethods } from "./types-recommended.ts";

type Values = Partial<Record<RecommendedKey, RecommendedValue>>;

/** "recall.limit": 8 > { recall: { limit: 8 } }; the model goes through the AI settings save instead. */
function configPatch(values: Values): Record<string, Record<string, RecommendedValue>> {
  const patch: Record<string, Record<string, RecommendedValue>> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === "ai.model") continue;
    const [group, name] = key.split(".") as [string, string];
    patch[group] = { ...patch[group], [name]: value };
  }
  return patch;
}

export function recommendedMethods(stateDir: string, calls: EngineCalls, saveLlm: (form: LlmForm) => Promise<unknown>): RecommendedViewMethods {
  const readBefore = (config: AppConfig): Values => (config.features.recommendedBefore ? (JSON.parse(config.features.recommendedBefore) as Values) : {});

  async function view(): Promise<RecommendedView> {
    const config = await calls.getConfig();
    return {
      items: recommendedItems(config, stateDir),
      isDismissed: config.features.recommendedSeen === recommendationRevision(config),
      canUndo: Object.keys(readBefore(config)).length > 0,
    };
  }

  async function write(values: Values): Promise<void> {
    const patch = configPatch(values);
    if (Object.keys(patch).length) await calls.putConfig(patch);
    // The AI settings save also brings gbrain's own model setting in line
    if (values["ai.model"] !== undefined) {
      const { ai } = await calls.getConfig();
      await saveLlm({ provider: ai.provider, baseUrl: ai.baseUrl, model: String(values["ai.model"]), claudeBin: ai.claudeBin });
    }
  }

  return {
    getRecommended: view,

    async applyRecommended(keys) {
      const config = await calls.getConfig();
      const picked = recommendedItems(config, stateDir).filter((item) => keys.includes(item.key));
      if (!picked.length) return view();
      // The first value seen per key is the one to go back to, also after several presses
      const before: Values = { ...Object.fromEntries(picked.map((item) => [item.key, getPointer(config, item.key.split("."))])), ...readBefore(config) };
      await calls.putConfig({ features: { recommendedBefore: JSON.stringify(before) } });
      await write(Object.fromEntries(picked.map((item) => [item.key, item.recommended])));
      return view();
    },

    async undoRecommended() {
      await write(readBefore(await calls.getConfig()));
      await calls.putConfig({ features: { recommendedBefore: "" } });
      return view();
    },

    async dismissRecommended() {
      await calls.putConfig({ features: { recommendedSeen: recommendationRevision(await calls.getConfig()) } });
      return view();
    },
  };
}
