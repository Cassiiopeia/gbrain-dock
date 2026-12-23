// Whether gbrain-dock serve installs new releases by itself. config.json's update.auto decides when it holds a value; without
// one the default is on, except in isolated (--home) and GBRAIN_DOCK_HEADLESS runs, which never replace a program by default
// (a test run or script must not update the gbrain-dock it was started from unless it is told to).

import { fixedSetting, readAdminSettings } from "./admin-settings.ts";
import { configPath } from "./config.ts";
import type { Ctx } from "./context.ts";
import { readJsonObject } from "./fsutil.ts";
import { isHeadless } from "./headless.ts";

export interface AutoUpdateSetting {
  enabled: boolean;
  /** config.json holds update.auto (the user or an installer chose). */
  explicit: boolean;
}

export function autoUpdateSetting(ctx: Pick<Ctx, "stateDir" | "isolated" | "env">): AutoUpdateSetting {
  const read = readJsonObject(configPath(ctx.stateDir));
  const update = read.state === "ok" ? read.value.update : undefined;
  const saved = update && typeof update === "object" && !Array.isArray(update) ? (update as Record<string, unknown>).auto : undefined;
  // The administrator's value counts as chosen: over the file when locked or from the environment, else only without one
  const managed = readAdminSettings(ctx.stateDir).entries.filter((entry) => entry.key === "update.auto");
  const fixed = fixedSetting(ctx.stateDir, "update.auto");
  const chosen = fixed?.value ?? saved ?? managed[0]?.value;
  if (typeof chosen === "boolean") return { enabled: chosen, explicit: true };
  return { enabled: !ctx.isolated && !isHeadless(ctx), explicit: false };
}
