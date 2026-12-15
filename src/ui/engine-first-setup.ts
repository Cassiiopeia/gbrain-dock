// The first-setup screens of the UI over the engine API (/brain-import/*).

import type { BrainDiscovery } from "../onboarding/brain-discovery.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { FirstSetupApplied, FirstSetupPlan, FirstSetupUndone, FirstSetupViewMethods } from "./types-first-setup.ts";

export function firstSetupMethods(calls: EngineCalls): FirstSetupViewMethods {
  return {
    discoverFirstSetup: () => calls.call<BrainDiscovery>("GET", "/brain-import/discover"),
    planFirstSetupImport: (request) => calls.call<FirstSetupPlan>("POST", "/brain-import/plan", request),
    applyFirstSetupImport: (request) => calls.call<FirstSetupApplied>("POST", "/brain-import/apply", request),
    undoFirstSetupImport: () => calls.call<FirstSetupUndone>("POST", "/brain-import/undo", {}),
  };
}
