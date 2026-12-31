// Attachments kept outside the brain folder that a restore over a damaged database still has to copy back. The brain
// works without them, so they never hold the server: the copy is tried again at each start and from the screen.

import { cpSync, existsSync, rmSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { backupFolder, STORAGE_PART } from "./store.ts";

export interface OwedAttachments {
  backupName: string;
  /** The attachment folder the brain uses */
  storagePath: string;
  /** Why the last copy failed, for the screen */
  failure?: string;
}

const owedPath = (ctx: Ctx) => join(ctx.stateDir, "restore-attachments.json");

/** Whether the drive or mounted volume of a path is connected; the folder itself may be gone and is then made again. */
export const isDriveThere = (path: string) => existsSync(/^\/Volumes\/[^/]+/.exec(resolve(path))?.[0] ?? parse(resolve(path)).root);

export const writeOwedAttachments = (ctx: Ctx, owed: OwedAttachments) => writeJsonAtomic(owedPath(ctx), owed);
export const forgetOwedAttachments = (ctx: Ctx) => rmSync(owedPath(ctx), { force: true });

/** Null when nothing is owed; a record that cannot be read is said, never taken as nothing to do. */
export function readOwedAttachments(ctx: Ctx): OwedAttachments | { unreadableFile: string } | null {
  const read = readJsonObject(owedPath(ctx));
  if (read.state === "missing") return null;
  return read.state === "ok" ? (read.value as unknown as OwedAttachments) : { unreadableFile: owedPath(ctx) };
}

/** Copies what is owed; only the missing files come back. A failure is kept for the screen, never thrown. */
export function copyOwedAttachments(ctx: Ctx): void {
  const owed = readOwedAttachments(ctx);
  if (!owed || "unreadableFile" in owed) return;
  try {
    // A folder made where a drive should be would take the copy and be hidden once the drive is back
    if (!isDriveThere(owed.storagePath)) throw new Error(m("rare.attachmentsDriveGone"));
    cpSync(join(backupFolder(ctx, owed.backupName), STORAGE_PART), owed.storagePath, { recursive: true, force: false });
    forgetOwedAttachments(ctx);
  } catch (error) {
    // The record stays, so the next start or the screen tries again
    writeOwedAttachments(ctx, { ...owed, failure: errorMessage(error).split("\n")[0] });
  }
}
