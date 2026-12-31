// The steps a restore over a damaged database must run after its folder switch before the brain is served. The record travels inside the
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

/** Null when nothing is owed; a record that cannot be read is said, never taken as nothing to do. */
export function readPendingRestore(ctx: Ctx): PendingRestore | { unreadableFile: string } | null {
  const file = pendingPath(brainDir(ctx));
  const read = readJsonObject(file);
  if (read.state === "missing") return null;
  return read.state === "ok" ? (read.value as unknown as PendingRestore) : { unreadableFile: file };
}

export const forgetPendingRestore = (ctx: Ctx) => rmSync(pendingPath(brainDir(ctx)), { force: true });

/** Why the server stays off and gbrain's own jobs wait; null when nothing is owed. */
export function pendingRestoreHold(ctx: Ctx): Error | null {
  const pending = readPendingRestore(ctx);
  if (!pending) return null;
  if ("unreadableFile" in pending) return new Error(m("rare.restoreRecordUnreadable", { file: pending.unreadableFile }));
  return new Error(pending.failure ? m("rare.restoreUnfinishedWhy", { failure: pending.failure }) : m("rare.restoreUnfinished"));
}
