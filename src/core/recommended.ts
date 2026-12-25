// The values this version of the app recommends: its own defaults, so a release that changes a default
// recommends the new one. Nothing is downloaded, and nothing is changed until a person presses apply.

import { DEFAULT_CONFIG, type AppConfig } from "./config.ts";
import { fixedSetting } from "./custom-setup.ts";
import { getPointer } from "./fsutil.ts";
import { PROVIDERS, type LlmProvider } from "./llm.ts";

export type RecommendedKey = "ai.model" | "recall.limit" | "recall.timeoutMs" | "recall.pauseSeconds" | "summarize.timeoutSeconds";
export type RecommendedValue = string | number;

export interface RecommendedItem {
  key: RecommendedKey;
  current: RecommendedValue;
  recommended: RecommendedValue;
}

const DEFAULT_KEYS: RecommendedKey[] = ["recall.limit", "recall.timeoutMs", "recall.pauseSeconds", "summarize.timeoutSeconds"];
// A model is suggested only where the app knows the provider's model names; gateways and local models are the user's own
const MODEL_PROVIDERS: LlmProvider[] = ["openai", "anthropic", "google"];

/** Every value this version recommends for this setup, whether or not it differs. */
function recommendedValues(config: AppConfig): [RecommendedKey, RecommendedValue][] {
  const values: [RecommendedKey, RecommendedValue][] = DEFAULT_KEYS.map((key) => [key, getPointer(DEFAULT_CONFIG, key.split(".")) as number]);
  const provider = config.ai.provider as LlmProvider;
  if (MODEL_PROVIDERS.includes(provider) && config.ai.model) values.unshift(["ai.model", PROVIDERS[provider].exampleModel]);
  return values;
}

/** Recommended values that differ from the current ones; a value custom setup fixed is not offered. */
export function recommendedItems(config: AppConfig, stateDir: string): RecommendedItem[] {
  return recommendedValues(config)
    .map(([key, recommended]) => ({ key, recommended, current: getPointer(config, key.split(".")) as RecommendedValue }))
    .filter((item) => item.current !== item.recommended && !fixedSetting(stateDir, item.key));
}

/** Changes when a release recommends something else: a dismissed card then comes back. */
export const recommendationRevision = (config: AppConfig): string => recommendedValues(config).map(([key, value]) => `${key}=${value}`).join(";");
