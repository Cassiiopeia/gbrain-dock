// Recommended values on the Settings screen.

import type { RecommendedItem, RecommendedKey } from "../core/recommended.ts";

export interface RecommendedView {
  /** Recommendations that changed since this installation last saw them. */
  items: RecommendedItem[];
  /** Something was applied and can be put back. */
  canUndo: boolean;
}

export interface RecommendedViewMethods {
  getRecommended(): Promise<RecommendedView>;
  applyRecommended(keys: RecommendedKey[]): Promise<RecommendedView>;
  undoRecommended(): Promise<RecommendedView>;
  dismissRecommended(): Promise<RecommendedView>;
  /** Closes the applied card: there is no way back afterwards. */
  forgetRecommendedUndo(): Promise<RecommendedView>;
}
