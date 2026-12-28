// The first-setup screens and the existing-gbrain screen of the UI over the engine API (/brain-import/*, /existing-gbrain).

import type { BrainDiscovery } from "../onboarding/brain-discovery.ts";
import type { ExistingGbrainView } from "../onboarding/existing-gbrain.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { FirstSetupPlan, FirstSetupProgress, FirstSetupUndoable, FirstSetupUndone, FirstSetupViewMethods } from "./types-first-setup.ts";

export function firstSetupMethods(calls: EngineCalls): FirstSetupViewMethods {
  return {
    getExistingGbrain: () => calls.call<ExistingGbrainView>("GET", "/existing-gbrain"),
    useFolderBrain: () => calls.call<{ chosen: true }>("POST", "/database-address/use-folder", {}),
    answerExistingGbrain: (request) => calls.call<ExistingGbrainView>("POST", "/existing-gbrain/choose", request),
    discoverFirstSetup: () => calls.call<BrainDiscovery>("GET", "/brain-import/discover"),
    planFirstSetupImport: (request) => calls.call<FirstSetupPlan>("POST", "/brain-import/plan", request),
    applyFirstSetupImport: (request) => calls.call<{ started: true }>("POST", "/brain-import/apply", request),
    firstSetupProgress: () => calls.call<FirstSetupProgress>("GET", "/brain-import/progress"),
    stopFirstSetupImport: () => calls.call<{ stopped: boolean }>("POST", "/brain-import/stop", {}),
    getUndoableImport: () => calls.call<FirstSetupUndoable>("GET", "/brain-import/undo"),
    undoFirstSetupImport: () => calls.call<FirstSetupUndone>("POST", "/brain-import/undo", {}),
  };
}
