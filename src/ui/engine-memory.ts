// The memory screen of the UI over the engine API.

import type { OrphanResult, OrphanScan } from "../core/contract-orphans.ts";
import type { MemoryHome, MemoryList, MemoryPage, MemoryDeleteResult } from "../core/contract-memory.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { MemoryViewMethods } from "./types-memory.ts";

export function memoryMethods(calls: EngineCalls): MemoryViewMethods {
  return {
    listMemory: (params) => calls.call<MemoryList>("GET", `/memory?${new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string")).toString()}`),
    getMemoryHome: () => calls.call<MemoryHome>("GET", "/memory/own"),
    getMemoryPage: (slug, sourceId) => calls.call<MemoryPage>("GET", `/memory/page?${new URLSearchParams({ slug, ...(sourceId ? { source: sourceId } : {}) }).toString()}`),
    deleteMemory: (request) => calls.call<MemoryDeleteResult>("POST", "/memory/delete", request),
    scanOrphans: () => calls.call<OrphanScan>("POST", "/memory/orphans/scan", {}),
    deleteOrphans: (request) => calls.call<OrphanResult>("POST", "/memory/orphans/delete", request),
    restoreOrphans: (request) => calls.call<OrphanResult>("POST", "/memory/orphans/restore", request),
  };
}
