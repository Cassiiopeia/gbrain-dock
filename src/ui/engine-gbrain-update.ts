// gbrain update methods for the engine adapter: status, check, channel/pin, apply, rollback.

import { engineError } from "./engine-calls.ts";
import { EngineCallError, type EngineCalls, type HttpMethod } from "./engine-calls.ts";
import { UiUnavailableError, type EngineAdapter, type GbrainUpdateState } from "./types.ts";
import { m } from "../core/i18n.ts";

export type GbrainUpdateMethods = Pick<
  EngineAdapter,
  "getGbrainUpdate" | "checkGbrainUpdate" | "updateGbrainSettings" | "applyGbrainUpdate" | "rollbackGbrainUpdate"
>;

/** Hours between checks: an integer from 1 to 168. */
export function checkHours(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 168) throw new EngineCallError("invalid_interval", m("engine-gbrain-update.03"));
  return value;
}

export function gbrainUpdateMethods(calls: EngineCalls): GbrainUpdateMethods {
  async function send(method: HttpMethod, path: string, body?: unknown): Promise<GbrainUpdateState> {
    const response = await calls.callRaw<GbrainUpdateState>(method, path, body);
    if (response.ok) return response.data as GbrainUpdateState;
    if (response.code === "not_implemented") throw new UiUnavailableError(m("engine-gbrain-update.01"));
    throw engineError(response);
  }

  return {
    getGbrainUpdate: () => send("GET", "/gbrain/update"),
    checkGbrainUpdate: () => send("POST", "/gbrain/update/check", {}),
    async updateGbrainSettings(patch) {
      const next: { autoUpdate?: boolean; channel?: string; checkIntervalHours?: number } = {};
      if (patch.checkIntervalHours !== undefined) next.checkIntervalHours = checkHours(patch.checkIntervalHours);
      if (typeof patch.autoUpdate === "boolean") next.autoUpdate = patch.autoUpdate;
      if (typeof patch.channel === "string") {
        const trimmed = patch.channel.trim();
        if (!trimmed) throw new EngineCallError("invalid_channel", m("engine-gbrain-update.02"));
        next.channel = trimmed;
      }
      await calls.putConfig({ gbrain: next });
      return send("GET", "/gbrain/update");
    },
    applyGbrainUpdate: (request) => send("POST", "/gbrain/update/apply", { ...(request?.isBusyConfirmed === true ? { isBusyConfirmed: true } : {}), ...(request?.isSharedDatabaseConfirmed === true ? { isSharedDatabaseConfirmed: true } : {}), ...(request?.isDatabaseBackupSkipped === true ? { isDatabaseBackupSkipped: true } : {}) }),
    rollbackGbrainUpdate: () => send("POST", "/gbrain/update/rollback", {}),
  };
}
