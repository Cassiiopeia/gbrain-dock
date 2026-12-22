// Mock of the settings reset (dev server --mock): two changed values, reset and restored in memory.

import type { SettingsResetMethods } from "../types-settings.ts";

export function mockSettingsResetMethods(): SettingsResetMethods {
  const all = [{ key: "port", current: 4131, fallback: 3131 }, { key: "schedule.enabled", current: true, fallback: false }];
  let changes = all;
  let lastReset: { at: string; backup: string; keys: string[] } | null = null;
  return {
    getSettingsReset: async () => ({ changes, lastReset }),
    async runSettingsReset(keys) {
      lastReset = { at: new Date().toISOString(), backup: "/Users/me/.gbrain-dock/config.json.pre-reset", keys };
      changes = changes.filter((change) => !keys.includes(change.key));
      return { keys, backup: lastReset.backup };
    },
    async restoreSettingsReset() {
      const keys = lastReset?.keys ?? [];
      changes = all;
      lastReset = null;
      return { keys };
    },
    stopUninstallSizes: async () => ({ stopped: true }),
  };
}
