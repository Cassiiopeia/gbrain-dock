// The steps a restore over a damaged database must run after its folder switch before the brain is served. The record travels inside the
// restored brain folder: it shows up exactly when that folder is switched in, and leaves with it when another
// restore or a rollback puts a different brain there.

import { existsSync, rmSync } from "node:fs";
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
  /** The last try failed on the gbrain upgrade: a newer gbrain may be installed over it */
  isUpgradeFailed?: boolean;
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

/** Written while a newer gbrain is tried over a restore: what to put back if it is cut off or fails. */
export const repairJournalPath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "restore-repair.json");
export const hasRepairJournal = (ctx: Pick<Ctx, "stateDir">) => existsSync(repairJournalPath(ctx));

/** Why the server stays off and gbrain's own jobs wait; null when nothing is owed. */
export function pendingRestoreHold(ctx: Ctx): Error | null {
  if (hasRepairJournal(ctx)) return new Error(m("rare.restoreUnfinished"));
  const pending = readPendingRestore(ctx);
  if (!pending) return null;
  if ("unreadableFile" in pending) return new Error(m("rare.restoreRecordUnreadable", { file: pending.unreadableFile }));
  return new Error(pending.failure ? m("rare.restoreUnfinishedWhy", { failure: pending.failure }) : m("rare.restoreUnfinished"));
}
