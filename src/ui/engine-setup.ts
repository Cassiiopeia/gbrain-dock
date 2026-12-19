// The first-run guide and the search choice of the UI over the engine API.

import type { EngineCalls } from "./engine-calls.ts";
import type { EmbeddingApplyResult, EmbeddingChoiceState, SetupDetection, SetupModeView, SetupViewMethods, StepRun } from "./types-setup.ts";

export function setupMethods(calls: EngineCalls): SetupViewMethods {
  return {
    getSetupDetection: () => calls.call<SetupDetection>("GET", "/setup/detect"),
    getSetupModes: () => calls.call<{ modes: SetupModeView[] }>("GET", "/setup/modes"),
    runSetupStep: (request) => calls.call<StepRun>("POST", "/setup/step", request),
    getEmbeddingChoice: () => calls.call<EmbeddingChoiceState>("GET", "/setup/embedding"),
    setEmbeddingChoice: (choice) => calls.call<EmbeddingApplyResult>("POST", "/setup/embedding", choice),
  };
}
