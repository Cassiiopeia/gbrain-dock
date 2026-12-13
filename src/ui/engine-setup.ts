// The first-run guide of the UI over the engine API.

import type { EngineCalls } from "./engine-calls.ts";
import type { SetupDetection, SetupModeView, SetupViewMethods, StepRun } from "./types-setup.ts";

export function setupMethods(calls: EngineCalls): SetupViewMethods {
  return {
    getSetupDetection: () => calls.call<SetupDetection>("GET", "/setup/detect"),
    getSetupModes: () => calls.call<{ modes: SetupModeView[] }>("GET", "/setup/modes"),
    runSetupStep: (request) => calls.call<StepRun>("POST", "/setup/step", request),
  };
}
