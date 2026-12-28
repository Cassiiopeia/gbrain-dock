// The per-user Start Menu shortcut of the installed gbrain-dock (%APPDATA%\Microsoft\Windows\Start Menu\Programs), so Windows
// search finds the app and the user can reopen it after closing the tray. It runs gbrain-dock.exe without
// arguments (opens the management window) and uses the exe's own icon. Written wherever the Apps & features entry is.
// Where the msi already put an entry in the Start Menu of all users, this one is left out: search would show the app twice.

import { existsSync, rmSync } from "node:fs";
import { win32 } from "node:path";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { m } from "./i18n.ts";
import { DISPLAY_NAME, exeName } from "./product.ts";
import { spawnHidden } from "./hidden-process.ts";

const SHORTCUT_NAME = `${DISPLAY_NAME}.lnk`;

const SCRIPT = `$ErrorActionPreference = 'Stop'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:GBRAIN_DOCK_LNK)
[void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $env:GBRAIN_DOCK_LNK))
$link.TargetPath = $env:GBRAIN_DOCK_EXE
$link.WorkingDirectory = $env:GBRAIN_DOCK_DIR
$link.IconLocation = $env:GBRAIN_DOCK_EXE + ',0'
$link.Description = $env:GBRAIN_DOCK_DESCRIPTION
$link.Save()`;

/** Runs the shortcut script; tests and isolated checks pass a stub instead of spawning PowerShell. */
export type ShortcutRunner = (script: string, env: Record<string, string>) => Promise<number>;

const realRunner: ShortcutRunner = async (script, env) => {
  const argv = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
  const child = spawnHidden(argv, { env: { ...process.env, ...env }, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  return child.exited;
};

interface ShortcutOpts {
  run?: ShortcutRunner;
  platform?: string;
}

export function startMenuShortcutPath(ctx: Pick<Ctx, "env" | "home">): string {
  const appData = ctx.env.APPDATA || win32.join(ctx.home, "AppData", "Roaming");
  return win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", SHORTCUT_NAME);
}

/** The entry of the msi, for everyone on the computer. */
function allUsersShortcutPath(ctx: Pick<Ctx, "env">): string {
  return win32.join(ctx.env.ProgramData || ctx.env.PROGRAMDATA || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs", SHORTCUT_NAME);
}

/** Creates (or refreshes) the shortcut. Never throws: a failure only means it is tried again at the next start. */
export async function registerStartMenuShortcut(ctx: Pick<Ctx, "isolated" | "installDir" | "env" | "home">, opts: ShortcutOpts = {}): Promise<{ ok: boolean; error?: string }> {
  if (ctx.isolated || (opts.platform ?? process.platform) !== "win32") return { ok: false, error: "skipped" };
  const exe = win32.join(ctx.installDir, exeName("win32"));
  try {
    if (existsSync(allUsersShortcutPath(ctx))) {
      removeStartMenuShortcut(ctx, opts);
      return { ok: true };
    }
    const code = await (opts.run ?? realRunner)(SCRIPT, { GBRAIN_DOCK_LNK: startMenuShortcutPath(ctx), GBRAIN_DOCK_EXE: exe, GBRAIN_DOCK_DIR: ctx.installDir, GBRAIN_DOCK_DESCRIPTION: m("start-menu.description", { product: DISPLAY_NAME }) });
    return code === 0 ? { ok: true } : { ok: false, error: `powershell exited with ${code}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export function removeStartMenuShortcut(ctx: Pick<Ctx, "isolated" | "env" | "home">, opts: Pick<ShortcutOpts, "platform"> = {}): boolean {
  if (ctx.isolated || (opts.platform ?? process.platform) !== "win32") return false;
  rmSync(startMenuShortcutPath(ctx), { force: true });
  return true;
}
