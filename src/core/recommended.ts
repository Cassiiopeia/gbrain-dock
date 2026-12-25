// The values this version of the app recommends: its own defaults. A "new" recommendation is one that differs from the
// baseline this installation last saw, so a value a person chose is never nagged about until a release changes it.
// Nothing is downloaded, and nothing is changed until a person presses apply.

import { DEFAULT_CONFIG, type AppConfig } from "./config.ts";
import { fixedSetting, readCustomSetup } from "./custom-setup.ts";
import { getPointer } from "./fsutil.ts";
import { PROVIDERS, type LlmProvider } from "./llm.ts";

export type RecommendedKey = "ai.model" | "recall.limit" | "recall.timeoutMs" | "recall.pauseSeconds" | "summarize.timeoutSeconds";
export type RecommendedValue = string | number;
/** Table key ("ai.model.<provider>" for models) > value. */
export type RecommendationTable = Record<string, RecommendedValue>;

export interface RecommendedItem {
  key: RecommendedKey;
  current: RecommendedValue;
  recommended: RecommendedValue;
}

const DEFAULT_KEYS: RecommendedKey[] = ["recall.limit", "recall.timeoutMs", "recall.pauseSeconds", "summarize.timeoutSeconds"];
// A model is suggested only where the app knows the provider's model names; gateways and local models are the user's own
const MODEL_PROVIDERS: LlmProvider[] = ["openai", "anthropic", "google"];
const MODEL_PREFIX = "ai.model.";

/** Everything this version recommends, independent of how this PC is set up. */
export function recommendationTable(): RecommendationTable {
  return Object.fromEntries([
    ...DEFAULT_KEYS.map((key) => [key, getPointer(DEFAULT_CONFIG, key.split(".")) as number]),
    ...MODEL_PROVIDERS.map((provider) => [`${MODEL_PREFIX}${provider}`, PROVIDERS[provider].exampleModel]),
  ]);
}

/** Table key > the setting it recommends for this setup; null when it does not apply or is not the person's to change. */
function offeredItem(config: AppConfig, stateDir: string, tableKey: string, recommended: RecommendedValue): RecommendedItem | null {
  const isModel = tableKey.startsWith(MODEL_PREFIX);
  if (isModel && (tableKey !== `${MODEL_PREFIX}${config.ai.provider}` || !config.ai.model)) return null;
  const key = (isModel ? "ai.model" : tableKey) as RecommendedKey;
  // A value custom setup names is the organisation's choice, locked or not
  if (fixedSetting(stateDir, key) || readCustomSetup(stateDir).entries.some((entry) => entry.key === key)) return null;
  const current = getPointer(config, key.split(".")) as RecommendedValue;
  return current === recommended ? null : { key, current, recommended };
}

/**
 * The recommendations that changed since `baseline` and can be applied here. A changed one that cannot is taken into
 * the returned baseline, so it is not offered later as if it were new.
 */
export function newRecommendations(config: AppConfig, stateDir: string, baseline: RecommendationTable): { items: RecommendedItem[]; baseline: RecommendationTable } {
  const items: RecommendedItem[] = [];
  const next = { ...baseline };
  for (const [tableKey, recommended] of Object.entries(recommendationTable())) {
    if (baseline[tableKey] === recommended) continue;
    const offered = offeredItem(config, stateDir, tableKey, recommended);
    if (offered) items.push(offered);
    else next[tableKey] = recommended;
  }
  return { items, baseline: next };
}

/** Table key of an offered item. */
export const tableKeyOf = (config: AppConfig, key: RecommendedKey): string => (key === "ai.model" ? `${MODEL_PREFIX}${config.ai.provider}` : key);
