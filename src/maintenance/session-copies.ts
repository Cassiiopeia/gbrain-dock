// Copies of the pages a session cleanup removes: one folder per cleanup, one file per session, deleted after SESSION_COPY_KEEP_DAYS.
// They sit in their own folder, not in backups: a backup is kept by choice, removed conversation text is not.

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { writeJsonAtomic } from "../core/fsutil.ts";

/** The copies hold conversation text the person removed, so they do not stay for good. */
export const SESSION_COPY_KEEP_DAYS = 30;
/** Folder in the state folder; the uninstall backup skips it and every uninstall removes it. */
export const SESSION_COPY_DIRECTORY = "session-copies";
const DAY_MILLISECONDS = 86_400_000;

export interface SessionCopy {
  folder: string;
  /** ISO time after which the folder is deleted. */
  deleteAfter: string;
}

export const sessionCopiesRoot = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, SESSION_COPY_DIRECTORY);

/** The folder of one cleanup run; made by the first session written into it. */
export function newCopyFolder(ctx: Ctx): string {
  return join(sessionCopiesRoot(ctx), ctx.now().toISOString().replace(/[:.]/g, "-"));
}

/** One session's pages as a file of its own (this user only). `number` keeps the name free of the session id. */
export function writeSessionCopy(folder: string, number: number, sessionId: string, pages: { slug: string; page: unknown }[]): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeJsonAtomic(join(folder, `${number}.json`), { sessionId, pages }, { private: true });
}

/** The copy folders that exist, newest first. */
export function listSessionCopies(ctx: Ctx): SessionCopy[] {
  const root = sessionCopiesRoot(ctx);
  const copies: SessionCopy[] = [];
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    const folder = join(root, name);
    try {
      copies.push({ folder, deleteAfter: new Date(statSync(folder).mtimeMs + SESSION_COPY_KEEP_DAYS * DAY_MILLISECONDS).toISOString() });
    } catch {
      // Removed meanwhile: nothing to list
      continue;
    }
  }
  return copies.sort((a, b) => b.folder.localeCompare(a.folder));
}

/** Deletes the copies past their days. A folder that cannot be removed is logged and tried again next time. */
export function pruneSessionCopies(ctx: Ctx, log: (line: string) => void = () => {}): void {
  for (const copy of listSessionCopies(ctx)) {
    if (Date.parse(copy.deleteAfter) > ctx.now().getTime()) continue;
    try {
      rmSync(copy.folder, { recursive: true, force: true });
      log(`[sessions cleanup] copy older than ${SESSION_COPY_KEEP_DAYS} days deleted: ${copy.folder}`);
    } catch (error) {
      // Kept for the next run: one folder that cannot go must not stop the others
      log(`[sessions cleanup] old copy not deleted: ${copy.folder}: ${errorMessage(error)}`);
    }
  }
}
