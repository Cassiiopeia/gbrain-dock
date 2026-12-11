// One test for "is this the same file": a running gbrain-dock.exe is compared with the installed one, and the same file can be
// spelled differently (8.3 short names, slashes, junctions, letter case).

import { existsSync, realpathSync } from "node:fs";
import { win32 } from "node:path";

function canonical(path: string): string {
  try {
    if (existsSync(path)) return realpathSync.native(path);
  } catch {
    // Unreadable path (permissions, race): the textual form below still compares.
  }
  return win32.normalize(path);
}

export function isSameFile(a: string, b: string): boolean {
  return canonical(a).toLowerCase() === canonical(b).toLowerCase();
}
