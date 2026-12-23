// Which optional features the user switched on.

import type { FeatureSettings } from "../core/trial-features.ts";

/** Contract implemented by either the live engine or the in-memory mock store. */
export interface FeatureViewMethods {
  getFeatureSettings(): Promise<FeatureSettings>;
  /** Merges: choices given replace those ids only. */
  saveFeatureSettings(patch: FeatureSettings): Promise<void>;
}
