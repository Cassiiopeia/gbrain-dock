// What a move back leaves on disk while it runs, and how the next start undoes or finishes it.
// Plain file moves only, so it works without gbrain or PostgreSQL.

import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { realPathOf } from "./move-back-sources.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import { isDockCommand, realProcessOps, type ProcessOps } from "../serve/proc.ts";
import { type FolderMark, restoreFolderMarks } from "./move-back-sources.ts";

export interface Journal {
  /** The Dock process doing the move: while it lives, nobody else may touch the folders. */
  pid: number;
  brainDir: string;
  asideDir: string;
  /** Ownership marks of source folders outside the brain folder, as they were */
  marks: FolderMark[];
  /** A restore with no brain before it: what is in the brain folder is half made */
  isNewFolder?: boolean;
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

/** Why gbrain work waits while a journal is left; null when none is. */
export const unfinishedMoveBackReason = (ctx: Ctx): string | null => (hasUnfinishedMoveBack(ctx) ? "a restore or move could not be undone; quit GBrain-Dock and start it again" : null);

/** The queue jobs that write into the brain by themselves; a restore or move (gbrain_cli) still runs, it is the way out. */
const HELD_JOB_KINDS = new Set(["maintenance", "gbrain_upgrade"]);
export const holdDuringUnfinishedMoveBack = (ctx: Ctx) => (kind: string): string | null => (HELD_JOB_KINDS.has(kind) ? unfinishedMoveBackReason(ctx) : null);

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
  const journal = existsSync(journalPath(ctx)) ? (JSON.parse(readFileSync(journalPath(ctx), "utf8")) as Journal) : null;
  // A pid can belong to another program after a restart: only a live Dock keeps the folders
  if (journal && journal.pid !== process.pid && proc.isAlive(journal.pid) && isDockCommand(await proc.commandLine(journal.pid))) {
    throw new DockError("already_running", `a move to the built-in database is still running in gbrain-dock (pid ${journal.pid}); end it and start again`);
  }
  rmSync(exportFolder(ctx), { recursive: true, force: true });
  if (!journal) return false;
  if (journal.isNewFolder) {
    restoreFolderMarks(journal.marks);
    rmSync(journal.brainDir, { recursive: true, force: true });
  }
  // No aside folder: the crash came before the rename and the old brain never moved
  if (existsSync(journal.asideDir)) {
    restoreFolderMarks(journal.marks);
    // Safe to remove: what is here is the half-built copy, the original is the aside folder
    rmSync(journal.brainDir, { recursive: true, force: true });
    rmSync(join(journal.asideDir, MARKS_COPY_NAME), { force: true });
    renameSync(journal.asideDir, journal.brainDir);
  }
  forgetPendingToken(ctx);
  rmSync(journalPath(ctx), { force: true });
  return true;
}
