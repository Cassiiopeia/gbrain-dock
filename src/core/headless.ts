// Headless runs (tests, scripted E2E): no tray icon, no management window or browser, no message box.
//   GBRAIN_DOCK_HEADLESS=1   everything visible is off
//   GBRAIN_DOCK_HEADLESS=0   the tray icon stays on even in an isolated (--home) run
// An isolated (--home) run shows no tray icon by default: it would sit next to the real user's icon on the same
// taskbar and look like it. The management window still opens there unless GBRAIN_DOCK_HEADLESS=1 (UI checks use --home).

import { win32 } from "node:path";
import type { Ctx } from "./context.ts";

type EnvCtx = Pick<Ctx, "env">;

function headlessValue(env: Record<string, string | undefined>): boolean | null {
  const value = env.GBRAIN_DOCK_HEADLESS?.trim().toLowerCase();
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return null;
}

/** True when GBRAIN_DOCK_HEADLESS=1: no window, browser or message box is opened. */
export function isHeadless(ctx: EnvCtx): boolean {
  return headlessValue(ctx.env) === true;
}

/** True when `serve --tray` must not show the tray icon: GBRAIN_DOCK_HEADLESS=1, or an isolated run without GBRAIN_DOCK_HEADLESS=0. */
export function isTrayOff(ctx: Pick<Ctx, "env" | "isolated">): boolean {
  return headlessValue(ctx.env) ?? ctx.isolated;
}

/** A command started detached without a console window: behind `conhost.exe --headless` on Windows, unchanged elsewhere. */
export function headlessCommand(ctx: Pick<Ctx, "env">, cmd: string[], platform = process.platform): string[] {
  if (platform !== "win32") return cmd;
  const systemRoot = ctx.env.SystemRoot || ctx.env.SYSTEMROOT || "C:\\Windows";
  return [win32.join(systemRoot, "System32", "conhost.exe"), "--headless", ...cmd];
}
