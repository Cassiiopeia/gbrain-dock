// gbrain-dock autostart [status]        is gbrain-dock registered to start (with the tray) at sign-in (macOS: LaunchAgent)
// gbrain-dock autostart on [--apply]    register the installed gbrain-dock.exe: HKCU Run value "gbrain-dock" -> serve --tray
// gbrain-dock autostart off [--apply]   remove the Run value
// An applied on/off is recorded in autostart.json, so the first-run default (on) never undoes a later "off".
// Isolated (--home) runs never touch the registry: they plan only, and --apply is refused.

import { existsSync } from "node:fs";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { autostartExe, autostartValue, autostartEntry, planAutostart, readAutostart, readAutostartChoice, setAutostart, type RegRunner } from "../core/autostart.ts";
import type { ParsedArgs } from "../cli.ts";
import { hostPlatform } from "../core/platform.ts";

export interface AutostartDeps {
  reg?: RegRunner;
  /** Whether the installed gbrain-dock.exe exists (tests pass a stub). */
  exeExists?: (path: string) => boolean;
}

type Action = "status" | "on" | "off";

export async function autostartCommand(ctx: Ctx, args: ParsedArgs, deps: AutostartDeps = {}): Promise<CommandResult> {
  const action = (args.positionals[0] ?? "status") as Action;
  if (!["status", "on", "off"].includes(action)) throw new DockError("bad_arguments", `unknown autostart action: ${action}`, "gbrain-dock autostart [status|on|off] [--apply]");
  const exe = autostartExe(ctx);
  const exeExists = (deps.exeExists ?? existsSync)(exe);
  const base = { ...autostartEntry(ctx), exe, exeExists, isolated: ctx.isolated };

  if (action === "status") {
    const current = await readAutostart(ctx, deps.reg);
    const desired = autostartValue(ctx);
    const code = current === null ? "disabled" : current === desired ? "enabled" : "different";
    return ok("autostart", code, { ...base, current, desired, registryRead: !ctx.isolated, choice: readAutostartChoice(ctx) }, { next: code === "enabled" ? null : "gbrain-dock autostart on --apply" });
  }

  if (ctx.apply && ctx.isolated) {
    throw new DockError("isolated_registry", "autostart is not applied in an isolated (--home) run: the sign-in entry is shared with the real user", "run without --home to change autostart");
  }
  if (action === "on" && ctx.apply && !exeExists) {
    throw new DockError("not_installed", `the installed ${hostPlatform.appExe} was not found: ${exe}`, hostPlatform.isMac ? "move the app into /Applications and start it from there once" : "run the downloaded gbrain-dock.exe once: it installs itself");
  }
  const plan = await planAutostart(ctx, action === "on", deps.reg);
  if (!ctx.apply) return ok("autostart", plan.change === "none" ? "up_to_date" : "plan", { ...base, ...plan }, { next: plan.change === "none" ? null : `gbrain-dock autostart ${action} --apply` });
  await setAutostart(ctx, action === "on", deps.reg);
  return ok("autostart", plan.change === "none" ? "up_to_date" : "applied", { ...base, ...plan }, { apply: plan.change !== "none" });
}
