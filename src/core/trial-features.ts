// The one list of features a person can try before they become the default. Adding one = an entry here, its texts
// (features.<id>.title / .line in the UI locales), its picture and one isFeatureOn(id) check in its screen.

/** trial: off until kept. default: on unless turned off. removed: hidden, and its id leaves `seen` on the next save. */
export type TrialStage = "trial" | "default" | "removed";

export interface TrialFeature {
  id: string;
  stage: TrialStage;
}

export interface TrialFeatureView extends TrialFeature {
  isEnabled: boolean;
  /** The introduction card was already shown (kept, turned down or switched by hand). */
  isSeen: boolean;
}

export interface FeatureSettings {
  choices: Record<string, boolean>;
  seen: string[];
  /** Feature cards already answered (core/highlights.ts); apart from `seen`, so an older version keeps them. */
  answeredHighlights?: string[];
  /** Recommended values (core/recommended.ts), JSON: what this installation last saw, and what applying changed */
  recommendedBaseline?: string;
  recommendedBefore?: string;
}

export const TRIAL_FEATURES: readonly TrialFeature[] = [{ id: "activityStrip", stage: "default" }];

export const isKnownFeature = (id: string): boolean => TRIAL_FEATURES.some((feature) => feature.id === id && feature.stage !== "removed");

/** The features a person can see, with what is stored about each. */
export function featureViews(stored: FeatureSettings, features: readonly TrialFeature[] = TRIAL_FEATURES): TrialFeatureView[] {
  return features
    .filter((feature) => feature.stage !== "removed")
    .map((feature) => {
      const choice = stored.choices[feature.id];
      const isEnabled = feature.stage === "default" ? choice !== false : choice === true;
      return { ...feature, isEnabled, isSeen: stored.seen.includes(feature.id) || choice !== undefined };
    });
}
