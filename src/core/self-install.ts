// A gbrain-dock.exe downloaded from the release page runs from wherever the user put it (Downloads, the desktop), but the
// automatic update, the sign-in start entry and the tray all work on the installed copy (%LOCALAPPDATA%\<product>\gbrain-dock.exe).
// On launch this puts the running exe there when it is missing or newer than the installed one; a copy of unknown version stays.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { compareSemver } from "./semver.ts";
import { isSameFile } from "./same-file.ts";
import { installLayout, readMarker, writeMarker } from "./update.ts";
import { VERSION } from "../version.ts";

export interface SelfInstallResult {
  /** installed: copied for the first time; replaced: an older installed copy was swapped; delegated: the installed copy is used as it is; skipped: nothing to do here. */
  action: "installed" | "replaced" | "delegated" | "skipped";
  /** The gbrain-dock.exe the supervisor should be started from; null when this process is the one to use. */
  exe: string | null;
  note: string | null;
}

const sha256File = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

export function ensureInstalled(ctx: Ctx, opts: { platform?: string; execPath?: string; version?: string; now?: () => Date } = {}): SelfInstallResult {
  const platform = opts.platform ?? process.platform;
  const running = resolve(opts.execPath ?? process.execPath);
  const skipped = (note: string): SelfInstallResult => ({ action: "skipped", exe: null, note });
  if (platform !== "win32") return skipped("not windows");
  if (ctx.isolated) return skipped("isolated run");
  // A checkout runs through bun: there is no gbrain-dock.exe to copy.
  if (/^bun(\.exe)?$/i.test(basename(running))) return skipped("run from a checkout");
  const layout = installLayout(ctx);
  if (isSameFile(running, layout.exe)) return skipped("already the installed copy");
  const version = opts.version ?? VERSION;
  const now = (opts.now ?? (() => new Date()))().toISOString();
  try {
    mkdirSync(layout.dir, { recursive: true });
    const marker = readMarker(layout);
    if (existsSync(layout.exe)) {
      // Same or newer installed copy: it updates itself, so it is the one to run. Without a readable marker the installed
      // version is unknown, and an older exe from Downloads must not replace a newer one: the installed copy stays.
      if (!marker) return { action: "delegated", exe: layout.exe, note: "installed copy has no readable marker; it is used as it is" };
      if (compareSemver(version, marker.version) <= 0) return { action: "delegated", exe: layout.exe, note: `installed ${marker.version} is used` };
    }
    // Copy next to the target first and check it: a full disk or a virus scanner never leaves a cut-off gbrain-dock.exe behind.
    rmSync(layout.next, { force: true });
    copyFileSync(running, layout.next);
    if (statSync(layout.next).size !== statSync(running).size) throw new Error("the copy of gbrain-dock.exe is incomplete");
    if (!existsSync(layout.exe)) {
      renameSync(layout.next, layout.exe);
      writeMarker(layout, { version, sha256: sha256File(layout.exe), previous: null, installedAt: now, by: "launch" });
      return { action: "installed", exe: layout.exe, note: `copied to ${layout.exe}` };
    }
    // A gbrain-dock.old.exe still running (a window of the previous version) cannot be deleted: it is moved aside, as the installer does.
    try {
      rmSync(layout.old, { force: true });
    } catch {
      // Locked: keep it under another name; the next install clears it.
      renameSync(layout.old, join(layout.dir, `gbrain-dock.old.${Date.now()}.exe`));
    }
    renameSync(layout.exe, layout.old);
    try {
      renameSync(layout.next, layout.exe);
    } catch (e) {
      // Put the previous gbrain-dock.exe back before reporting the failure.
      renameSync(layout.old, layout.exe);
      throw e;
    }
    writeMarker(layout, { version, sha256: sha256File(layout.exe), previous: { version: marker!.version, sha256: marker!.sha256 }, installedAt: now, by: "launch" });
    return { action: "replaced", exe: layout.exe, note: `installed ${marker!.version} replaced by ${version}` };
  } catch (e) {
    // The installed copy may be in use (locked) or the folder not writable: run what is installed, else this process.
    rmSync(layout.next, { force: true });
    return existsSync(layout.exe) ? { action: "delegated", exe: layout.exe, note: errorMessage(e) } : skipped(errorMessage(e));
  }
}
