// Recommended values on the Settings screen.

import type { RecommendedItem, RecommendedKey } from "../core/recommended.ts";

export interface RecommendedView {
  /** Values that differ from what this version recommends. */
  items: RecommendedItem[];
  /** "Later" was pressed for this set of recommendations. */
  isDismissed: boolean;
  /** Something was applied and can be put back. */
  canUndo: boolean;
}

export interface RecommendedViewMethods {
  getRecommended(): Promise<RecommendedView>;
  applyRecommended(keys: RecommendedKey[]): Promise<RecommendedView>;
  undoRecommended(): Promise<RecommendedView>;
  dismissRecommended(): Promise<RecommendedView>;
}
