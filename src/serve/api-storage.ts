// Engine API routes of the storage view: locations with sizes (measured in the background, see storage-sizes.ts),
// opening a folder, and the backup cleanup.

import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import { cleanupBackups, storageFolder } from "../core/storage.ts";
import { createStorageSizes } from "../core/storage-sizes.ts";
import { body, type RouteHandler } from "./api-system.ts";

export interface StorageRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  openFolder: (path: string) => void;
}

export function storageRoutes(deps: StorageRouteDeps): Record<string, RouteHandler> {
  const sizes = createStorageSizes();
  return {
    "GET /storage": async () => ok("storage", "status", sizes.snapshot(deps.requestCtx(false))),
    "POST /storage/open": async (req) => {
      const request = await body<{ id?: unknown }>(req);
      const folder = typeof request.id === "string" ? storageFolder(deps.requestCtx(false), request.id) : null;
      if (!folder) throw new DockError("bad_request", "id is not an existing storage folder");
      deps.openFolder(folder);
      return ok("storage", "applied", { opened: folder }, { apply: true });
    },
    "POST /storage/cleanup": async () => {
      const result = cleanupBackups(deps.requestCtx(true));
      sizes.invalidate();
      return ok("storage cleanup", "applied", result, { apply: true });
    },
  };
}
