// The first-setup screens of the UI over the engine API (/brain-import/*).

import type { BrainDiscovery } from "../onboarding/brain-discovery.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { FirstSetupPlan, FirstSetupProgress, FirstSetupUndone, FirstSetupViewMethods } from "./types-first-setup.ts";

export function firstSetupMethods(calls: EngineCalls): FirstSetupViewMethods {
  return {
    discoverFirstSetup: () => calls.call<BrainDiscovery>("GET", "/brain-import/discover"),
    planFirstSetupImport: (request) => calls.call<FirstSetupPlan>("POST", "/brain-import/plan", request),
    applyFirstSetupImport: (request) => calls.call<{ started: true }>("POST", "/brain-import/apply", request),
    firstSetupProgress: () => calls.call<FirstSetupProgress>("GET", "/brain-import/progress"),
    stopFirstSetupImport: () => calls.call<{ stopped: boolean }>("POST", "/brain-import/stop", {}),
    undoFirstSetupImport: () => calls.call<FirstSetupUndone>("POST", "/brain-import/undo", {}),
  };
}
