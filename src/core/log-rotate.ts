// Size-limited rotation shared by every log file gbrain-dock writes: <name>.log, then <name>.log.1 (newest) .. .log.<keep>.
// One utility for all of them, so no log grows without bound.

import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";

export const LOG_MAX_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP_FILES = 5;

export interface RotateOptions {
  maxBytes?: number;
  /** Rotated files kept next to the live one. */
  keep?: number;
}

/** Name of the n-th rotated file (1 = newest). */
export function rotatedName(path: string, index: number): string {
  return `${path}.${index}`;
}

/** Moves the log to <path>.1 (shifting older ones, dropping the oldest) when it is larger than maxBytes. True when it rotated. */
export function rotateLogFile(path: string, opts: RotateOptions = {}): boolean {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const keep = Math.max(1, opts.keep ?? LOG_KEEP_FILES);
  try {
    if (!existsSync(path) || statSync(path).size <= maxBytes) return false;
    rmSync(rotatedName(path, keep), { force: true });
    for (let index = keep - 1; index >= 1; index--) {
      if (existsSync(rotatedName(path, index))) renameSync(rotatedName(path, index), rotatedName(path, index + 1));
    }
    renameSync(path, rotatedName(path, 1));
    return true;
  } catch {
    // Rotation is best effort (a file another process holds open): the next write tries again.
    return false;
  }
}

/** Appends text, rotating first when the file is already over the limit. Never throws: a log must not stop its writer. */
export function appendRotating(path: string, text: string, opts: RotateOptions = {}): boolean {
  if (!text) return true;
  try {
    mkdirSync(dirname(path), { recursive: true });
    rotateLogFile(path, opts);
    appendFileSync(path, text, "utf8");
    return true;
  } catch {
    // A locked or full disk only loses the line.
    return false;
  }
}
