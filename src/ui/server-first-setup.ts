// /api/first-setup/* and /api/existing-gbrain routes of the UI server. Returns the data to answer with, or undefined when the request is not one of them.

import type { EngineAdapter } from "./types.ts";

export async function firstSetupRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "POST /api/database-address/use-folder":
      return { data: await api.useFolderBrain() };
    case "GET /api/existing-gbrain":
      return { data: await api.getExistingGbrain() };
    case "POST /api/existing-gbrain/answer":
      return { data: await api.answerExistingGbrain(await readBody()) };
    case "GET /api/first-setup/discover":
      return { data: await api.discoverFirstSetup() };
    case "POST /api/first-setup/plan":
      return { data: await api.planFirstSetupImport(await readBody()) };
    case "POST /api/first-setup/apply":
      return { data: await api.applyFirstSetupImport(await readBody()) };
    case "GET /api/first-setup/progress":
      return { data: await api.firstSetupProgress() };
    case "POST /api/first-setup/stop":
      return { data: await api.stopFirstSetupImport() };
    case "GET /api/first-setup/undo":
      return { data: await api.getUndoableImport() };
    case "POST /api/first-setup/undo":
      return { data: await api.undoFirstSetupImport() };
    default:
      return undefined;
  }
}
