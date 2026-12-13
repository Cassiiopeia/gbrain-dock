// The part of EngineAdapter behind the first-run guide: what this PC already has, the registered ways of using the app
// with their steps, and running one step.

import type { SetupDetection } from "../onboarding/detect.ts";
import type { SetupAnswers, SetupModeView, StepRun } from "../onboarding/registry.ts";

export type { SetupAnswers, SetupDetection, SetupModeView, StepRun };

export interface SetupStepRequest {
  mode: string;
  step: string;
  answers?: SetupAnswers;
}

export interface SetupViewMethods {
  getSetupDetection(): Promise<SetupDetection>;
  getSetupModes(): Promise<{ modes: SetupModeView[] }>;
  runSetupStep(request: SetupStepRequest): Promise<StepRun>;
}
