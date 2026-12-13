// The brains screen of the UI over the engine API.

import type { Access } from "../brains/admin.ts";
import type { BrainSearch, BrainView } from "../brains/brains.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { BrainViewMethods } from "./types-brains.ts";

export function brainMethods(calls: EngineCalls): BrainViewMethods {
  return {
    listBrains: () => calls.call<{ brains: BrainView[] }>("GET", "/brains"),
    connectBrain: (request) => calls.call<BrainView>("POST", "/brains", request),
    setBrainEnabled: (request) => calls.call<BrainView>("POST", "/brains/enabled", request),
    removeBrain: (request) => calls.call<{ removed: string }>("POST", "/brains/remove", request),
    searchBrains: (q, brains) => calls.call<BrainSearch>("GET", `/brains/search?${new URLSearchParams({ q, ...(brains === null ? {} : { brains }) }).toString()}`),
    brainAccess: (id) => calls.call<Access>("GET", `/brains/access?${new URLSearchParams({ id }).toString()}`),
    saveBrainKey: (change) => calls.call<{ id: string; key: string }>("POST", "/brains/keys", change),
    revokeBrainKey: (request) => calls.call<{ revoked: string }>("POST", "/brains/keys/revoke", request),
  };
}
