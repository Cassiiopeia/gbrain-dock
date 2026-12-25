// Made-up recommended values for the demo UI: two differ until they are applied.

import type { RecommendedItem } from "../../core/recommended.ts";
import type { RecommendedViewMethods } from "../types-recommended.ts";

const SAMPLE: RecommendedItem[] = [
  { key: "ai.model", current: "claude-haiku-4-5", recommended: "claude-haiku-5-5" },
  { key: "recall.limit", current: 3, recommended: 5 },
  { key: "summarize.timeoutSeconds", current: 300, recommended: 600 },
];

export function mockRecommendedMethods(): RecommendedViewMethods {
  let items = [...SAMPLE];
  let isDismissed = false;
  const view = async () => ({ items, isDismissed, canUndo: items.length < SAMPLE.length });
  return {
    getRecommended: view,
    async applyRecommended(keys) {
      items = items.filter((item) => !keys.includes(item.key));
      return view();
    },
    async undoRecommended() {
      items = [...SAMPLE];
      return view();
    },
    async dismissRecommended() {
      isDismissed = true;
      return view();
    },
  };
}
