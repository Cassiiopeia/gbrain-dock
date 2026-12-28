// /api/update* and /api/gbrain/update* routes of the UI server: this app's updates and gbrain's.
// Returns the data to answer with, or undefined when the request is not an update route.

import type { EngineAdapter } from "./types.ts";

export async function updateRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/update":
      return { data: await api.getUpdateState() };
    case "POST /api/update/check":
      await readBody<Record<string, never>>();
      return { data: await api.checkUpdates() };
    case "POST /api/update/settings":
      return { data: await api.updateUpdateSettings(await readBody<{ auto?: boolean; channel?: "stable" | "beta"; checkIntervalHours?: number }>()) };
    case "POST /api/update/apply":
      return { data: await api.applyUpdate(await readBody<{ rollback?: boolean }>()) };
    case "GET /api/gbrain/update":
      return { data: await api.getGbrainUpdate() };
    case "POST /api/gbrain/update/check":
      await readBody<Record<string, never>>();
      return { data: await api.checkGbrainUpdate() };
    case "POST /api/gbrain/update/settings":
      return { data: await api.updateGbrainSettings(await readBody<{ autoUpdate?: boolean; channel?: string; checkIntervalHours?: number }>()) };
    case "POST /api/gbrain/update/apply":
      return { data: await api.applyGbrainUpdate(await readBody<{ isBusyConfirmed?: boolean; isSharedDatabaseConfirmed?: boolean; isDatabaseBackupSkipped?: boolean }>()) };
    case "POST /api/gbrain/update/rollback":
      await readBody<Record<string, never>>();
      return { data: await api.rollbackGbrainUpdate() };
    default:
      return undefined;
  }
}
