// What a move back leaves on disk while it runs, and how the next start undoes or finishes it.
// Plain file moves only, so it works without gbrain or PostgreSQL.

import { m } from "../core/i18n.ts";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { realPathOf } from "./move-back-sources.ts";
import { readJsonObject, writeTextAtomic } from "../core/fsutil.ts";
import { isDockCommand, realProcessOps, type ProcessOps } from "../serve/proc.ts";
import { type FolderMark, restoreFolderMarks } from "./move-back-sources.ts";
import { listAsideFolders } from "./aside-folder.ts";
import { brainDir } from "../core/brain.ts";
import { cutSwapHold, hasCutSwap } from "./private-server-swap.ts";
import { hasRepairJournal, pendingRestoreHold, readPendingRestore } from "../core/pending-restore.ts";

export interface Journal {
  /** The Dock process doing the move: while it lives, nobody else may touch the folders. */
  pid: number;
  brainDir: string;
  asideDir: string;
  /** Ownership marks of source folders outside the brain folder, as they were */
  marks: FolderMark[];
  /** A restore with no brain before it: what is in the brain folder is half made */
  isNewFolder?: boolean;
  /** Why the last try to undo it failed, for the screen */
  failure?: string;
}

/** Copy of the marks kept with the old brain folder, since the journal is deleted on success */
export const MARKS_COPY_NAME = "source-folder-marks.json";

const journalPath = (ctx: Ctx) => join(ctx.stateDir, "database-move-back.json");
/** Present from the switch until the new brain has Dock's token and the AI tools know it */
const tokenPendingPath = (ctx: Ctx) => join(ctx.stateDir, "database-move-back-token-pending");
/** A full plain copy of the brain while a move runs */
// gbrain refuses to export through a link, and the home may be one
export const exportFolder = (ctx: Ctx) => join(realPathOf(ctx.stateDir), "database-move-back-export");

export const writeJournal = (ctx: Ctx, journal: Journal) => writeTextAtomic(journalPath(ctx), JSON.stringify(journal), { private: true });

/** From here the new brain is the brain and already holds Dock's token. */
export const finishJournal = (ctx: Ctx) => rmSync(journalPath(ctx), { force: true });

/** A journal left on disk: the brain folder may be half made, so the server must not serve it and nothing new may start over it. */
export const hasUnfinishedMoveBack = (ctx: Ctx): boolean => existsSync(journalPath(ctx));

/** True when the only thing owed is a restore whose gbrain upgrade failed: the one hold a gbrain update may pass. */
export function isRestoreUpgradeOwed(ctx: Ctx): boolean {
  if (hasUnfinishedMoveBack(ctx) || hasCutSwap(ctx) || hasRepairJournal(ctx)) return false;
  const owed = readPendingRestore(ctx);
  return !!owed && !("unreadableFile" in owed) && !!owed.isUpgradeFailed;
}

/** Why the server stays off and gbrain's own jobs wait, for the screen; null when nothing is half done. */
export function unfinishedMoveBackHold(ctx: Ctx): Error | null {
  // A restore over a damaged database that switched and could not finish holds the same things back
  if (!hasUnfinishedMoveBack(ctx)) return cutSwapHold(ctx) ?? pendingRestoreHold(ctx);
  // Read while Dock starts: a journal that cannot be read must still give a message, not stop the start
  const read = readJsonObject(journalPath(ctx));
  if (read.state !== "ok") return new Error(unreadableJournalMessage(ctx));
  const { asideDir, failure } = read.value as Partial<Journal>;
  const said = failure ? m("rare.notUndoneWhy", { failure }) : m("rare.notUndone");
  return new Error(asideDir ? `${said}. ${m("rare.previousBrain", { dir: asideDir })}` : said);
}

/** The record named the previous brain's folder: without it the person has to look, so the folders and the steps are said. */
function unreadableJournalMessage(ctx: Ctx): string {
  const asides = listAsideFolders(brainDir(ctx)).map((folder) => folder.path);
  const where = { record: journalPath(ctx), brain: brainDir(ctx) };
  return asides.length ? m("rare.journalUnreadable", { ...where, folders: asides.join(", ") }) : m("rare.journalUnreadableNoAside", where);
}

/** The queue jobs that write into the brain by themselves; a restore or move (gbrain_cli) still runs, it is the way out. */
const HELD_JOB_KINDS = new Set(["maintenance", "gbrain_upgrade"]);
export const holdDuringUnfinishedMoveBack = (ctx: Ctx) => (kind: string): string | null =>
  HELD_JOB_KINDS.has(kind) && !(kind === "gbrain_upgrade" && isRestoreUpgradeOwed(ctx)) ? (unfinishedMoveBackHold(ctx)?.message ?? null) : null;

/** From here the new brain is the brain; a token is still owed to it. */
export function markSwitched(ctx: Ctx): void {
  writeTextAtomic(tokenPendingPath(ctx), "");
  rmSync(journalPath(ctx), { force: true });
  rmSync(exportFolder(ctx), { recursive: true, force: true });
}

export const isTokenPending = (ctx: Ctx) => existsSync(tokenPendingPath(ctx)) && !existsSync(journalPath(ctx));
export const forgetPendingToken = (ctx: Ctx) => rmSync(tokenPendingPath(ctx), { force: true });
/** The marker holds why the last try failed, for the screen */
export const noteOwedConnection = (ctx: Ctx, reason: string) => writeTextAtomic(tokenPendingPath(ctx), reason);
export const owedConnection = (ctx: Ctx) => (isTokenPending(ctx) ? { reason: readFileSync(tokenPendingPath(ctx), "utf8") } : null);

/** Puts the old brain folder back when a move back did not finish; call it before the gbrain server starts. */
export async function recoverMoveBack(ctx: Ctx, proc: ProcessOps = realProcessOps): Promise<boolean> {
  const read = readJsonObject(journalPath(ctx));
  if (read.state !== "ok" && existsSync(journalPath(ctx))) throw new DockError("recovery_required", unreadableJournalMessage(ctx));
  const journal = read.state === "ok" ? (read.value as unknown as Journal) : null;
  // A pid can belong to another program after a restart: only a live Dock keeps the folders
  if (journal && journal.pid !== process.pid && proc.isAlive(journal.pid) && isDockCommand(await proc.commandLine(journal.pid))) {
    throw new DockError("already_running", m("rare.moveRunning", { pid: journal.pid }));
  }
  rmSync(exportFolder(ctx), { recursive: true, force: true });
  if (!journal) return false;
  try {
    putOldBrainBack(journal);
  } catch (error) {
    // The reason stays in the journal so the screen can show it; the error still reaches the caller
    writeJournal(ctx, { ...journal, failure: errorMessage(error) });
    throw error;
  }
  forgetPendingToken(ctx);
  rmSync(journalPath(ctx), { force: true });
  return true;
}

/** Removes the half-made brain folder and renames the set-aside one back. */
function putOldBrainBack(journal: Journal): void {
  // A disk that is out looks like a rename that never happened: the journal has to stay until the folders can be seen
  for (const folder of [journal.asideDir, journal.brainDir]) {
    if (folder && !existsSync(dirname(folder))) throw new Error(m("rare.diskGone", { dir: dirname(folder) }));
  }
  if (journal.isNewFolder) {
    restoreFolderMarks(journal.marks);
    rmSync(journal.brainDir, { recursive: true, force: true });
  }
  // No aside folder: the crash came before the rename and the old brain never moved.
  // lstat: a set-aside link whose disk is unplugged is still the old brain
  if (journal.asideDir && lstatSync(journal.asideDir, { throwIfNoEntry: false })) {
    restoreFolderMarks(journal.marks);
    // Safe to remove: what is here is the half-built copy, the original is the aside folder
    rmSync(journal.brainDir, { recursive: true, force: true });
    rmSync(join(journal.asideDir, MARKS_COPY_NAME), { force: true });
    renameSync(journal.asideDir, journal.brainDir);
  }
}
