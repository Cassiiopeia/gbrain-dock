// Engine API calls shared by the engine adapter's method groups.

import { isJoinOnly } from "../brains/brains.ts";
import { keptAsIs } from "../maintenance/kept-as-is.ts";
import { loadConfig, type AppConfig } from "../core/config.ts";
import type { CommandResult, EngineStatus, MaintenanceStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { EngineClient } from "../serve/client.ts";
import { readPortChange } from "../serve/port-assign.ts";
import { readServerPid } from "../serve/runtime.ts";
import { mapEngineStatus, notInstalledAlert } from "./engine-mappers.ts";
import { UiUnavailableError, type SystemStatus } from "./types.ts";
import { m } from "../core/i18n.ts";

/** An engine call that answered ok: false. */
export class EngineCallError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

/** Engine API calls shared by the adapter's method groups. */
/** Refusals a person can meet on a screen, in the app's language. */
const REFUSALS: Record<string, string> = {
  already_running: "engine-calls.01",
  queue_busy: "engine-calls.01",
  brain_not_initialized: "engine-calls.noBrain",
  mcp_token_missing: "engine-calls.notConnected",
  gbrain_not_installed: "engine-calls.noGbrain",
  bun_not_found: "engine-calls.noGbrain",
  up_to_date: "engine-calls.upToDate",
  tool_in_use: "engine-calls.toolInUse",
  shared_database: "engine-calls.sharedDatabase",
  no_backup: "engine-calls.noBackup",
  gbrain_files_in_use: "engine-calls.filesInUse",
};

/** A command-line hint helps nobody on a screen. */
export function engineError(response: { code: string; error?: { message?: string; hint?: string } | null }): EngineCallError {
  const known = REFUSALS[response.code];
  if (known) return new EngineCallError(response.code, m(known));
  const message = response.error?.message ?? response.code;
  const hint = response.error?.hint;
  return new EngineCallError(response.code, hint && !hint.startsWith("gbrain-dock ") ? `${message} (${hint})` : message);
}

export interface EngineCalls {
  callRaw<T>(method: HttpMethod, path: string, body?: unknown): Promise<CommandResult<T>>;
  /** Unwraps data; ok: false becomes UiUnavailableError (not_implemented) or EngineCallError. */
  call<T>(method: HttpMethod, path: string, body?: unknown): Promise<T>;
  getConfig(): Promise<AppConfig>;
  putConfig(patch: Record<string, unknown>): Promise<AppConfig>;
  getStatus(): Promise<SystemStatus>;
  /** null when this engine runs without the maintenance runner. */
  getMaintenance(): Promise<MaintenanceStatus | null>;
  /** A file the engine streams (the log export); an error answer becomes an EngineCallError. */
  download(method: "GET" | "POST", path: string): Promise<Response>;
}

/** The maintenance runner status, or null when this engine has no runner. */
async function readMaintenance(call: EngineCalls["call"]): Promise<MaintenanceStatus | null> {
  try {
    return await call<MaintenanceStatus>("GET", "/maintenance");
  } catch (error) {
    // Without the runner the folder and capture views still render from config.json.
    if (error instanceof UiUnavailableError) return null;
    throw error;
  }
}

export function makeEngineCalls(ctx: Ctx, client: EngineClient): EngineCalls {
  async function callRaw<T>(method: HttpMethod, path: string, body?: unknown): Promise<CommandResult<T>> {
    try {
      return await client.call<T>(method, path, body);
    } catch (error) {
      // Transport failure: the server answers 503 for engine_unreachable.
      throw new EngineCallError("engine_unreachable", `gbrain-dock serve engine API did not answer (${errorMessage(error)})`);
    }
  }

  async function call<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    const response = await callRaw<T>(method, path, body);
    if (!response.ok) {
      if (response.code === "not_implemented") throw new UiUnavailableError(path);
      throw engineError(response);
    }
    return response.data as T;
  }

  async function getStatus(): Promise<SystemStatus> {
    const engineStatus = await call<EngineStatus>("GET", "/status");
    let lines: string[] = [];
    try {
      lines = (await call<{ lines: string[] }>("GET", "/logs?tail=200")).lines;
    } catch {
      // Logs are optional: the status view still renders without them.
      lines = [];
    }
    const pidRecord = readServerPid(ctx);
    const startedAt = pidRecord && pidRecord.pid === engineStatus.server.pid ? pidRecord.startedAt : null;
    const status = mapEngineStatus(engineStatus, loadConfig(ctx.stateDir), lines, startedAt, ctx.now(), readPortChange(ctx));
    if (isJoinOnly(ctx)) Object.assign(status, { isJoinOnly: true, onboardingCompleted: true });
    const kept = await keptAsIs(ctx);
    // The gbrain server is not gbrain-dock's concern here, so neither setup nor its alerts apply; that a server answers on the port is still said
    // gbrain-dock's own update notice below still applies
    if (kept) Object.assign(status, { keptAsIs: kept, onboardingCompleted: true, alert: status.isServerReachedOnly ? status.alert : null });
    // The reached-server notice can stay for good, so it gives way to the update notice
    if (status.alert && !(status.isServerReachedOnly && status.alert.isNotice)) return status;
    // An app that does not run from the installed executable is never replaced by the automatic update: say so instead of staying silent.
    try {
      const update = await call<{ auto: { notInstalled: string | null; notInstalledError: string | null; availableVersion: string | null } | null }>("GET", "/update/progress");
      status.alert = notInstalledAlert(update.auto) ?? status.alert;
    } catch {
      // The update state is optional here: the status renders without the alert.
    }
    return status;
  }

  return {
    callRaw,
    call,
    getConfig: async () => (await call<{ config: AppConfig }>("GET", "/config")).config,
    putConfig: (patch) => call<AppConfig>("PUT", "/config", patch),
    getStatus,
    getMaintenance: () => readMaintenance(call),
    async download(method, path) {
      if (!client.raw) throw new UiUnavailableError(path);
      let response: Response;
      try {
        response = await client.raw(method, path);
      } catch (error) {
        throw new EngineCallError("engine_unreachable", `serve engine API did not answer (${errorMessage(error)})`);
      }
      if (!response.ok) {
        const failed = (await response.json().catch(() => null)) as CommandResult | null;
        throw new EngineCallError(failed?.code ?? "download_failed", failed?.error?.message ?? `HTTP ${response.status}`);
      }
      return response;
    },
  };
}
