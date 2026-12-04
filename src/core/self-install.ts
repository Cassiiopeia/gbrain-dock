// Windows first run of a downloaded gbrain-dock.exe: copy it into the install folder (%LOCALAPPDATA%\<product>\gbrain-dock.exe) and run
// that copy, so autostart, self-update and the bun fallback all point at one stable path. macOS needs none of this:
// the app bundle is dragged to /Applications from the dmg and runs from there.

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Ctx } from "./context.ts";
import { isCompiledDock } from "./runtime-install.ts";
import { installLayout, readMarker, RELEASE_MARKER, swapIn } from "./update.ts";
import { writeJsonAtomic } from "./fsutil.ts";
import { fileSha256 } from "./download.ts";
import { VERSION } from "../version.ts";

export interface SelfInstallResult {
  /** installed: copied now; current: already running from the install folder; skipped: not a compiled Windows exe. */
  outcome: "installed" | "current" | "skipped";
  exe: string;
}

/**
 * Places the running gbrain-dock.exe into the install folder when it runs from anywhere else (Downloads, a USB stick).
 * An installed copy of the same or a newer version is kept; an older one is replaced (the release marker follows).
 */
export async function selfInstall(ctx: Ctx, deps: { execPath?: string; platform?: string } = {}): Promise<SelfInstallResult> {
  const execPath = resolve(deps.execPath ?? process.execPath);
  const layout = installLayout(ctx);
  if ((deps.platform ?? process.platform) !== "win32" || !isCompiledDock(execPath) || ctx.isolated) return { outcome: "skipped", exe: execPath };
  if (execPath.toLowerCase() === layout.exe.toLowerCase()) return { outcome: "current", exe: execPath };
  const marker = readMarker(layout);
  if (existsSync(layout.exe) && marker && !isOlder(marker.version, VERSION)) return { outcome: "current", exe: layout.exe };
  mkdirSync(layout.dir, { recursive: true });
  copyFileSync(execPath, layout.next);
  // Same swap as self-update: the old exe may be running, but a rename of a running exe works on Windows.
  swapIn(layout);
  writeJsonAtomic(layout.marker, {
    version: VERSION,
    sha256: await fileSha256(layout.exe),
    previous: marker ? { version: marker.version, sha256: marker.sha256 } : null,
    installedAt: ctx.now().toISOString(),
    by: `first run of ${execPath}`,
  });
  return { outcome: "installed", exe: layout.exe };
}

function isOlder(installed: string, running: string): boolean {
  const parse = (v: string) => v.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parse(installed), parse(running)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export { RELEASE_MARKER };
