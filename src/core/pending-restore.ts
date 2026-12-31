// The steps a restore over a damaged database still owes after its folder switch. The record travels inside the
// restored brain folder: it shows up exactly when that folder is switched in, and leaves with it when another
// restore or a rollback puts a different brain there.

import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Backup } from "../backup/store.ts";
import { brainDir } from "./brain.ts";
import type { Ctx } from "./context.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { m } from "./i18n.ts";

export const PENDING_RESTORE_FILE = "gbrain-dock-restore-finishing.json";

export interface PendingRestore {
  backup: Backup;
  /** Where the brain folder that was replaced went */
  setAside: string;
  isConfigDamaged: boolean;
  isGivingUpUpdateRecovery: boolean;
  /** Why the last try failed, for the screen */
  failure?: string;
}

const pendingPath = (brain: string) => join(brain, PENDING_RESTORE_FILE);

export const writePendingRestore = (brain: string, pending: PendingRestore) => writeJsonAtomic(pendingPath(brain), pending);

export function readPendingRestore(ctx: Ctx): PendingRestore | null {
  const read = readJsonObject(pendingPath(brainDir(ctx)));
  return read.state === "ok" ? (read.value as unknown as PendingRestore) : null;
}

export const forgetPendingRestore = (ctx: Ctx) => rmSync(pendingPath(brainDir(ctx)), { force: true });

/** Why the server stays off and gbrain's own jobs wait; null when nothing is owed. */
export function pendingRestoreHold(ctx: Ctx): Error | null {
  const pending = readPendingRestore(ctx);
  if (!pending) return null;
  return new Error(pending.failure ? m("rare.restoreUnfinishedWhy", { failure: pending.failure }) : m("rare.restoreUnfinished"));
}
