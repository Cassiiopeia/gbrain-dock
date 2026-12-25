// The part of EngineAdapter behind the first-run guide: what this PC already has, the registered ways of using the app
// with their steps, running one step, and the search choice (recommendation, saved choice, change in progress).

import type { SetupDetection } from "../onboarding/detect.ts";
import type { EmbeddingChangeState, EmbeddingChoice, EmbeddingChoiceView, EmbeddingPlan } from "../onboarding/embedding-choice.ts";
import type { SetupAnswers, SetupModeView, StepRun } from "../onboarding/registry.ts";

export type { EmbeddingChangeState, EmbeddingChoice, EmbeddingChoiceView, EmbeddingPlan, SetupAnswers, SetupDetection, SetupModeView, StepRun };

/** What the embedding card shows: this PC's recommendation, the saved choice and the change in progress. */
export interface EmbeddingChoiceState extends EmbeddingChoiceView {
  change: EmbeddingChangeState;
  /** A failed undo of a model change waits for the person: the brain was written to since */
  isCutChoiceWaiting?: boolean;
}

export interface EmbeddingApplyResult {
  plan: EmbeddingPlan;
  change: EmbeddingChangeState;
}

export interface SetupStepRequest {
  mode: string;
  step: string;
  answers?: SetupAnswers;
}

export interface SetupViewMethods {
  getSetupDetection(): Promise<SetupDetection>;
  getSetupModes(): Promise<{ modes: SetupModeView[] }>;
  runSetupStep(request: SetupStepRequest): Promise<StepRun>;
  getEmbeddingChoice(): Promise<EmbeddingChoiceState>;
  /** Saves the choice; on an existing brain the change runs in the background and getEmbeddingChoice follows it. */
  setEmbeddingChoice(choice: EmbeddingChoice): Promise<EmbeddingApplyResult>;
}
