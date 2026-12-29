// /api/memory* routes of the UI server: search and list what gbrain holds, one page, deleting one item, documents whose file is gone.
// Returns the data to answer with, or undefined when the request is not a memory route.

import type { OrphanRequest } from "../core/contract-orphans.ts";
import type { MemoryDeleteRequest } from "../core/contract-memory.ts";
import type { EngineAdapter } from "./types.ts";

export async function memoryRoute(api: EngineAdapter, method: string, pathname: string, query: URLSearchParams, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/memory":
      return { data: await api.listMemory(Object.fromEntries(query)) };
    case "GET /api/memory/own":
      return { data: await api.getMemoryHome() };
    case "GET /api/memory/page":
      return { data: await api.getMemoryPage(query.get("slug") ?? "", query.get("source") ?? undefined) };
    case "POST /api/memory/orphans/scan":
      return { data: await api.scanOrphans() };
    case "POST /api/memory/orphans/delete":
      return { data: await api.deleteOrphans(await readBody<OrphanRequest>()) };
    case "POST /api/memory/orphans/restore":
      return { data: await api.restoreOrphans(await readBody<OrphanRequest>()) };
    case "POST /api/memory/delete":
      return { data: await api.deleteMemory(await readBody<MemoryDeleteRequest>()) };
    default:
      return undefined;
  }
}
