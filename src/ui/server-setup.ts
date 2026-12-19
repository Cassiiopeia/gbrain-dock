// /api/setup* routes of the UI server (first-run guide). Returns the data to answer with, or undefined when the request is not one of them.

import type { EngineAdapter } from "./types.ts";

export async function setupRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/setup/detect":
      return { data: await api.getSetupDetection() };
    case "GET /api/setup/modes":
      return { data: await api.getSetupModes() };
    case "POST /api/setup/step":
      return { data: await api.runSetupStep(await readBody()) };
    case "GET /api/setup/embedding":
      return { data: await api.getEmbeddingChoice() };
    case "POST /api/setup/embedding":
      return { data: await api.setEmbeddingChoice(await readBody()) };
    default:
      return undefined;
  }
}
