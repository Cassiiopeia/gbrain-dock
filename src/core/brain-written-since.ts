// Used before anything old is put back over the brain in use: an interrupted update, a failed undo of a model change.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { brainDir, inspectBrain } from "./brain.ts";
import type { Ctx } from "./context.ts";
import { isBrainBackupPath } from "./gbrain-backup.ts";

/** Whether a brain file was written after `time`. A PostgreSQL brain lives outside the folder, so it counts as written. */
export function isBrainWrittenSince(ctx: Ctx, time: number): boolean {
  if (inspectBrain(ctx).engine === "postgres" || !Number.isFinite(time)) return true;
  const brain = brainDir(ctx);
  if (!existsSync(brain)) return false;
  return readdirSync(brain, { recursive: true, withFileTypes: true }).some((entry) => {
    const path = join(entry.parentPath, entry.name);
    return entry.isFile() && isBrainBackupPath(brain, path) && statSync(path).mtimeMs > time;
  });
}
