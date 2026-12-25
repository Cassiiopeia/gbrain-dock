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
  let canUndo = false;
  const view = async () => ({ items, canUndo });
  return {
    getRecommended: view,
    async applyRecommended(keys) {
      canUndo = canUndo || items.some((item) => keys.includes(item.key));
      items = items.filter((item) => !keys.includes(item.key));
      return view();
    },
    async undoRecommended() {
      items = [...SAMPLE];
      canUndo = false;
      return view();
    },
    async forgetRecommendedUndo() {
      canUndo = false;
      return view();
    },
    async dismissRecommended() {
      items = [];
      return view();
    },
  };
}
