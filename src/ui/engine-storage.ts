// Storage locations of the settings view over the engine API (GET /storage, POST /storage/open, POST /storage/cleanup).

import { m } from "../core/i18n.ts";
import type { StorageCleanup, StorageLocation } from "../core/contract.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import type { EngineAdapter, StorageView, UninstallOptions, UninstallPlanView } from "./types.ts";

const norm = (path: string) => `${path.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase()}/`;

/** The total counts each byte once: a location inside another (backups inside the data folder) is not added again. */
export function toStorageView(locations: StorageLocation[]): StorageView {
  const isNested = (row: StorageLocation) => locations.some((other) => other !== row && norm(row.path).startsWith(norm(other.path)) && norm(row.path) !== norm(other.path));
  return { locations, totalBytes: locations.filter((row) => !isNested(row)).reduce((sum, row) => sum + (row.bytes ?? 0), 0), sizesPending: locations.some((row) => row.sizePending === true) };
}

export function storageMethods(calls: EngineCalls): Pick<EngineAdapter, "getStorage" | "openStorage" | "cleanupStorage" | "getUninstallOptions" | "getUninstallPlan" | "runUninstall"> {
  const getStorage = async () => toStorageView(await calls.call<StorageLocation[]>("GET", "/storage"));
  return {
    getStorage,
    async openStorage(id) {
      if (typeof id !== "string" || !id) throw new EngineCallError("bad_request", m("engine-discover.03"));
      return calls.call<{ opened: string }>("POST", "/storage/open", { id });
    },
    async cleanupStorage() {
      const result = await calls.call<StorageCleanup>("POST", "/storage/cleanup", {});
      return { freedBytes: result.freedBytes, removed: result.removed.length, storage: await getStorage() };
    },
    getUninstallOptions: () => calls.call<UninstallOptions>("GET", "/uninstall/options"),
    getUninstallPlan: (choices) => calls.call<UninstallPlanView>("POST", "/uninstall/plan", { choices }),
    async runUninstall(confirm, choices) {
      if (typeof confirm !== "string" || !confirm.trim()) throw new EngineCallError("bad_request", m("engine-storage.01"));
      return calls.call<{ started: true }>("POST", "/uninstall/run", { confirm, choices });
    },
  };
}
