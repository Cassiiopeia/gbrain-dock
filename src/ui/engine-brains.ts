// The brains screen of the UI over the engine API.

import type { Access } from "../brains/admin.ts";
import type { BrainSearch, BrainView } from "../brains/brains.ts";
import type { MemoryList, MemoryPage } from "../core/contract-memory.ts";
import type { CreatedInvite } from "../brains/invite.ts";
import type { ToolChange } from "../brains/tools.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { BrainViewMethods } from "./types-brains.ts";

export function brainMethods(calls: EngineCalls): BrainViewMethods {
  return {
    previewBrainTools: (id, tools) => calls.call<{ changes: ToolChange[] }>("GET", `/brains/tools?${new URLSearchParams({ id, tools: String(tools) }).toString()}`),
    setBrainTools: (request) => calls.call<{ changes: ToolChange[] }>("POST", "/brains/tools", request),
    listBrains: () => calls.call<{ brains: BrainView[] }>("GET", "/brains"),
    connectBrain: (request) => calls.call<BrainView>("POST", "/brains", request),
    setBrainEnabled: (request) => calls.call<BrainView>("POST", "/brains/enabled", request),
    removeBrain: (request) => calls.call<{ removed: string }>("POST", "/brains/remove", request),
    searchBrains: (q, brains) => calls.call<BrainSearch>("GET", `/brains/search?${new URLSearchParams({ q, ...(brains === null ? {} : { brains }) }).toString()}`),
    browseBrain: (id, params) => calls.call<MemoryList>("GET", `/brains/browse?${new URLSearchParams({ ...params, id } as Record<string, string>).toString()}`),
    brainPage: (id, slug, sourceId) => calls.call<MemoryPage>("GET", `/brains/page?${new URLSearchParams({ id, slug, source: sourceId }).toString()}`),
    brainAccess: (id) => calls.call<Access>("GET", `/brains/access?${new URLSearchParams({ id }).toString()}`),
    saveBrainKey: (change) => calls.call<{ id: string; key: string }>("POST", "/brains/keys", change),
    revokeBrainKey: (request) => calls.call<{ revoked: string }>("POST", "/brains/keys/revoke", request),
    createBrainInvite: (request) => calls.call<CreatedInvite>("POST", "/brains/invite", request),
    checkBrainInvite: (request) => calls.call<{ name: string; url: string }>("POST", "/brains/invite/check", request),
  };
}
