// Whether gbrain-dock serve installs new releases by itself. config.json's update.auto decides when it holds a value; without
// one the default is on, except in isolated (--home) and GBRAIN_DOCK_HEADLESS runs, which never replace a program by default
// (a test run or script must not update the gbrain-dock it was started from unless it is told to).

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
  if (typeof saved === "boolean") return { enabled: saved, explicit: true };
  return { enabled: !ctx.isolated && !isHeadless(ctx), explicit: false };
}
