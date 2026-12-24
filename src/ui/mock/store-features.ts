// Trial feature choices of the mock console: kept in memory for one server run.
import type { FeatureViewMethods } from "../types.ts";

export function featureSettingsMethods(): FeatureViewMethods {
  let features = { choices: {} as Record<string, boolean>, seen: [] as string[], answeredHighlights: [] as string[] };
  return {
    getFeatureSettings: async () => structuredClone(features),
    saveFeatureSettings: async (patch) => {
      features = { seen: patch.seen, choices: { ...features.choices, ...patch.choices }, answeredHighlights: patch.answeredHighlights ?? features.answeredHighlights };
    },
  };
}
