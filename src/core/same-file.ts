// One test for "is this the same file": a running gbrain-dock.exe is compared with the installed one, and the same file can be
// spelled differently (8.3 short names, slashes, junctions, letter case).

import { existsSync, realpathSync } from "node:fs";
import { resolve, sep, win32 } from "node:path";

// The one spelling paths are compared in: the file system's own, in one letter case
const realSpelling = (path: string) => realpathSync.native(path).toLowerCase();

function canonical(path: string): string {
  try {
    if (existsSync(path)) return realSpelling(path);
  } catch {
    // Unreadable path (permissions, race): the textual form below still compares.
  }
  return win32.normalize(path).toLowerCase();
}

export function isSameFile(a: string, b: string): boolean {
  return canonical(a) === canonical(b);
}

/** Whether the path goes through the folder, as written or through links; null when a link cannot be followed. */
export function pointsInto(folder: string, path: string): boolean | null {
  if (!path) return false;
  if (resolve(path).toLowerCase().startsWith(resolve(folder).toLowerCase() + sep)) return true;
  try {
    return realSpelling(path).startsWith(realSpelling(folder) + sep);
  } catch (error) {
    // Nothing there is in no folder; anything else leaves it open
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? false : null;
  }
}
