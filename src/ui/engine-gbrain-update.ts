// gbrain update methods for the engine adapter: status, check, channel/pin, apply, rollback.

import { EngineCallError, type EngineCalls, type HttpMethod } from "./engine-calls.ts";
import { UiUnavailableError, type EngineAdapter, type GbrainUpdateState } from "./types.ts";
import { m } from "../core/i18n.ts";

export type GbrainUpdateMethods = Pick<
  EngineAdapter,
  "getGbrainUpdate" | "checkGbrainUpdate" | "updateGbrainSettings" | "applyGbrainUpdate" | "rollbackGbrainUpdate"
>;

export function gbrainUpdateMethods(calls: EngineCalls): GbrainUpdateMethods {
  async function send(method: HttpMethod, path: string, body?: unknown): Promise<GbrainUpdateState> {
    const response = await calls.callRaw<GbrainUpdateState>(method, path, body);
    if (response.ok) return response.data as GbrainUpdateState;
    if (response.code === "not_implemented") throw new UiUnavailableError(m("engine-gbrain-update.01"));
    const message = response.error?.message ?? response.code;
    throw new EngineCallError(response.code, response.error?.hint ? `${message} (${response.error.hint})` : message);
  }

  return {
    getGbrainUpdate: () => send("GET", "/gbrain/update"),
    checkGbrainUpdate: () => send("POST", "/gbrain/update/check", {}),
    async updateGbrainSettings(patch) {
      const next: { autoUpdate?: boolean; channel?: string } = {};
      if (typeof patch.autoUpdate === "boolean") next.autoUpdate = patch.autoUpdate;
      if (typeof patch.channel === "string") {
        const trimmed = patch.channel.trim();
        if (!trimmed) throw new EngineCallError("invalid_channel", m("engine-gbrain-update.02"));
        next.channel = trimmed;
      }
      await calls.putConfig({ gbrain: next });
      return send("GET", "/gbrain/update");
    },
    applyGbrainUpdate: () => send("POST", "/gbrain/update/apply", {}),
    rollbackGbrainUpdate: () => send("POST", "/gbrain/update/rollback", {}),
  };
}
