// Mock methods of the app update card for the standalone UI dev server (--mock).

import type { EngineAdapter, UpdateChannel } from "../types.ts";
import type { MockState } from "./store.ts";
import { pushLog } from "./store.ts";
import { nextMockVersion } from "./store-fixtures.ts";

export function mockUpdateMethods(state: MockState): Pick<EngineAdapter, "getUpdateState" | "checkUpdates" | "updateUpdateSettings" | "applyUpdate"> {
  return {
    async getUpdateState() {
      return { ...state.updateState };
    },
    async checkUpdates() {
      state.updateState = { ...state.updateState, lastCheckedAt: new Date().toISOString(), status: state.updateState.hasUpdate ? "idle" : "up_to_date" };
      pushLog(state, "info", "update", `Checked updates on ${state.updateState.channel} channel (latest: ${state.updateState.latestVersion})`);
      return { ...state.updateState };
    },
    async updateUpdateSettings(patch: { auto?: boolean; channel?: UpdateChannel; checkIntervalHours?: number }) {
      const { checkIntervalHours: _hours, ...rest } = patch;
      const channel = patch.channel ?? state.updateState.channel;
      const latestVersion = nextMockVersion(state.updateState.currentVersion, channel === "beta" ? "beta.1" : "");
      state.updateState = { ...state.updateState, ...rest, latestVersion, hasUpdate: true };
      pushLog(state, "info", "update", `Updated channel=${state.updateState.channel}, auto=${state.updateState.auto}`);
      return { ...state.updateState };
    },
    async applyUpdate(request) {
      if (request?.rollback) {
        const previous = state.updateState.rollbackVersion ?? "";
        state.updateState = { ...state.updateState, currentVersion: previous, rollbackVersion: undefined, auto: false, hasUpdate: true, status: "idle", progressPct: 0 };
        pushLog(state, "info", "update", `Went back to gbrain-dock ${previous}`);
        return { ...state.updateState };
      }
      state.updateState = { ...state.updateState, currentVersion: state.updateState.latestVersion, hasUpdate: false, status: "up_to_date", progressPct: 100 };
      pushLog(state, "info", "update", `Updated gbrain-dock to ${state.updateState.currentVersion}`);
      return { ...state.updateState };
    },
  };
}
