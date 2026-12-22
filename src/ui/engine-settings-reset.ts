// Settings reset and the stop of the uninstall window's size measuring, over the engine API.

import type { SettingsResetView } from "../core/settings-reset.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { SettingsResetMethods } from "./types-settings.ts";

export function settingsResetMethods(calls: EngineCalls): SettingsResetMethods {
  return {
    getSettingsReset: () => calls.call<SettingsResetView>("GET", "/settings/reset"),
    runSettingsReset: (keys) => calls.call<{ keys: string[]; backup: string }>("POST", "/settings/reset", { keys }),
    restoreSettingsReset: () => calls.call<{ keys: string[] }>("POST", "/settings/reset/restore", {}),
    stopUninstallSizes: () => calls.call<{ stopped: true }>("POST", "/uninstall/sizes/stop", {}),
  };
}
