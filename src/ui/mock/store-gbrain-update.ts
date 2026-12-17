// Mock gbrain update state (status, check, channel/pin, apply, rollback) without x.y.z version literals.

import { DEFAULT_CONFIG } from "../../core/config.ts";
import type { EngineAdapter, GbrainUpdateState } from "../types.ts";
import { m } from "../../core/i18n.ts";

export function mockGbrainUpdateMethods(pushLog: (level: "info" | "warn", source: string, message: string) => void): Pick<
  EngineAdapter,
  "getGbrainUpdate" | "checkGbrainUpdate" | "updateGbrainSettings" | "applyGbrainUpdate" | "rollbackGbrainUpdate"
> {
  const state: GbrainUpdateState = {
    channel: DEFAULT_CONFIG.gbrain.channel,
    autoUpdate: DEFAULT_CONFIG.gbrain.autoUpdate,
    current: { version: null, commit: "a1b2c3d4e5f6", ref: DEFAULT_CONFIG.gbrain.channel },
    latest: { version: null, commit: "f6e5d4c3b2a1", ref: DEFAULT_CONFIG.gbrain.channel },
    updateAvailable: true,
    lastCheckAt: "2026-12-03T09:00:00+09:00",
    lastCheckError: null,
    lastResult: null,
    isRestoreNeeded: false,
    rollbackTo: { version: null, commit: "998877665544", createdAt: "2026-12-01T10:00:00+09:00" },
    autoHold: null,
    inProgress: null,
  };

  return {
    getGbrainUpdate: async () => structuredClone(state),

    async checkGbrainUpdate() {
      state.lastCheckAt = new Date().toISOString();
      state.lastCheckError = null;
      pushLog("info", "gbrain-update", `${m("store-gbrain-update.01", { channel: state.channel })}`);
      return structuredClone(state);
    },

    async updateGbrainSettings(patch) {
      if (typeof patch.autoUpdate === "boolean") state.autoUpdate = patch.autoUpdate;
      if (typeof patch.channel === "string" && patch.channel.trim()) {
        state.channel = patch.channel.trim();
        if (state.latest) state.latest.ref = state.channel;
      }
      if (typeof patch.checkIntervalHours === "number") state.checkIntervalHours = patch.checkIntervalHours;
      pushLog("info", "gbrain-update", `${m("store-gbrain-update.02", { channel: state.channel })}${state.autoUpdate}`);
      return structuredClone(state);
    },

    async applyGbrainUpdate() {
      const from = state.current ? { version: state.current.version, commit: state.current.commit } : null;
      if (from) state.rollbackTo = { ...from, createdAt: new Date().toISOString() };
      if (state.latest) {
        state.current = { version: state.latest.version, commit: state.latest.commit, ref: state.channel };
      }
      state.updateAvailable = false;
      state.lastResult = {
        action: "update",
        state: "updated",
        from,
        to: state.latest,
        at: new Date().toISOString(),
        error: null,
        steps: ["backup ok", "install ok", "migrate ok", "start ok", "verify ok"],
      };
      pushLog("info", "gbrain-update", m("store-gbrain-update.03"));
      return structuredClone(state);
    },

    async rollbackGbrainUpdate() {
      if (!state.rollbackTo) throw new Error(m("store-gbrain-update.04"));
      const from = state.current ? { version: state.current.version, commit: state.current.commit } : null;
      const target = { version: state.rollbackTo.version, commit: state.rollbackTo.commit };
      state.current = { ...target, ref: state.channel };
      state.rollbackTo = from ? { ...from, createdAt: new Date().toISOString() } : null;
      state.lastResult = {
        action: "rollback",
        state: "rollback_done",
        from,
        to: target,
        at: new Date().toISOString(),
        error: null,
        steps: ["restore ok", "start ok", "verify ok"],
      };
      pushLog("info", "gbrain-update", m("store-gbrain-update.05"));
      return structuredClone(state);
    },
  };
}
