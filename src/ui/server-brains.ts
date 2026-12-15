// /api/brains* routes of the UI server. Returns the data to answer with, or undefined when the request is not one of them.

import type { EngineAdapter } from "./types.ts";

export async function brainRoute(api: EngineAdapter, method: string, pathname: string, query: URLSearchParams, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/brains":
      return { data: await api.listBrains() };
    case "POST /api/brains":
      return { data: await api.connectBrain(await readBody()) };
    case "POST /api/brains/enabled":
      return { data: await api.setBrainEnabled(await readBody()) };
    case "POST /api/brains/remove":
      return { data: await api.removeBrain(await readBody()) };
    case "GET /api/brains/tools":
      return { data: await api.previewBrainTools(query.get("id") ?? "", query.get("tools") === "true") };
    case "POST /api/brains/tools":
      return { data: await api.setBrainTools(await readBody()) };
    case "GET /api/brains/search":
      return { data: await api.searchBrains(query.get("q") ?? "", query.get("brains")) };
    case "GET /api/brains/browse":
      return { data: await api.browseBrain(query.get("id") ?? "", Object.fromEntries(query)) };
    case "GET /api/brains/page":
      return { data: await api.brainPage(query.get("id") ?? "", query.get("slug") ?? "", query.get("source") ?? "default") };
    case "GET /api/brains/access":
      return { data: await api.brainAccess(query.get("id") ?? "") };
    case "POST /api/brains/keys":
      return { data: await api.saveBrainKey(await readBody()) };
    case "POST /api/brains/keys/revoke":
      return { data: await api.revokeBrainKey(await readBody()) };
    case "POST /api/brains/invite":
      return { data: await api.createBrainInvite(await readBody()) };
    case "POST /api/brains/invite/check":
      return { data: await api.checkBrainInvite(await readBody()) };
    default:
      return undefined;
  }
}
