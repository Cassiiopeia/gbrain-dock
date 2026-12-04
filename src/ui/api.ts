import type { EngineAdapter } from "./types.ts";

export * from "./types.ts";

/**
 * Single integration boundary between the UI server and the gbrain-dock engine.
 * `gbrain-dock serve` passes the engine adapter (engine-adapter.ts); the standalone dev server with --mock passes the mock store.
 */
export function createUiApi(impl: EngineAdapter): EngineAdapter {

  return {
    getFeatures: () => impl.getFeatures(),
    getStatus: () => impl.getStatus(),
    controlServer: (action) => impl.controlServer(action),
    getOnboarding: () => impl.getOnboarding(),
    saveApiKey: (apiKey) => impl.saveApiKey(apiKey),
    revealApiKey: () => impl.revealApiKey(),
    runDoctor: () => impl.runDoctor(),
    runSetupInstall: () => impl.runSetupInstall(),
    getFlow: () => impl.getFlow(),
    startFlow: (from) => impl.startFlow(from),
    getHealth: () => impl.getHealth(),
    checkHealth: () => impl.checkHealth(),
    repairHealth: () => impl.repairHealth(),
    listHarnesses: () => impl.listHarnesses(),
    planHarness: (req) => impl.planHarness(req),
    applyHarness: (req) => impl.applyHarness(req),
    listFolders: () => impl.listFolders(),
    addFolder: (path) => impl.addFolder(path),
    removeFolder: (path) => impl.removeFolder(path),
    ingestFolder: (path) => impl.ingestFolder(path),
    openFolder: (path) => impl.openFolder(path),
    getCapture: () => impl.getCapture(),
    updateCapture: (patch) => impl.updateCapture(patch),
    getWorklog: (date, id) => impl.getWorklog(date, id),
    getUpdateState: () => impl.getUpdateState(),
    checkUpdates: () => impl.checkUpdates(),
    updateUpdateSettings: (patch) => impl.updateUpdateSettings(patch),
    applyUpdate: () => impl.applyUpdate(),
    getGbrainUpdate: () => impl.getGbrainUpdate(),
    checkGbrainUpdate: () => impl.checkGbrainUpdate(),
    updateGbrainSettings: (patch) => impl.updateGbrainSettings(patch),
    applyGbrainUpdate: () => impl.applyGbrainUpdate(),
    rollbackGbrainUpdate: () => impl.rollbackGbrainUpdate(),
    getSettings: () => impl.getSettings(),
    getLlm: () => impl.getLlm(),
    testLlm: (form) => impl.testLlm(form),
    saveLlm: (form) => impl.saveLlm(form),
    saveSettings: (patch) => impl.saveSettings(patch),
  };
}
