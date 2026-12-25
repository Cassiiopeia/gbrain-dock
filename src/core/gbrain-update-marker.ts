// The journal of a gbrain update or rollback: written before anything moves, removed once the brain is settled. While
// one waits (a held file, a linked brain, an unfinished restore) the server stays off and nothing writes over it.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { fileHolders } from "./file-holders.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import type { GbrainBackup } from "./gbrain-backup.ts";
import type { GbrainUpdateResult } from "./gbrain-update.ts";
import { LinkedBrainError, linkedBrainTrouble, type LinkedBrainProblem } from "./linked-brain.ts";

export function gbrainUpdateMarkerPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "run", "gbrain-update.inprogress.json");
}

/** From this format on the server never runs while a marker is there; earlier versions could leave one and go on. */
export const MARKER_FORMAT = 2;

/** Written before anything moves and removed once the brain is settled; a marker left behind means gbrain-dock died mid-update. */
export function writeInProgressMarker(ctx: Ctx, backup: GbrainBackup, action: "update" | "rollback"): void {
  writeJsonAtomic(gbrainUpdateMarkerPath(ctx), { format: MARKER_FORMAT, pid: process.pid, action, backupDir: backup.dir, databaseBackupName: backup.databaseBackupName, at: ctx.now().toISOString() });
}

export function clearInProgressMarker(ctx: Ctx): void {
  rmSync(gbrainUpdateMarkerPath(ctx), { force: true });
}

/** A recovery that could not run (a held file, a linked brain out of reach): the marker stays, so the next start tries again and no server starts before that. */
export function heldRecoveryReason(ctx: Pick<Ctx, "stateDir">): string | null {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state !== "ok") return null;
  if (read.value.isWaitingForMoveBack === true) return "an interrupted update is undone at the next start, after the unfinished restore or move; quit GBrain-Dock and start it again";
  const linked = read.value.linkedBrain as { reason?: string } | undefined;
  if (linked) return `an interrupted update could not be undone: ${linked.reason}`;
  return read.value.isWaitingForHolder === true ? "an interrupted update could not be undone because a program holds its files; close it, then start GBrain-Dock again" : null;
}

/** The same as an error: the server status then shows it (lastError). */
export const heldRecoveryHold = (ctx: Pick<Ctx, "stateDir">): Error | null => {
  const reason = heldRecoveryReason(ctx);
  return reason === null ? null : new Error(reason);
};

const isHeldFile = (error: unknown) => {
  const cause = (error as Error).cause as NodeJS.ErrnoException | undefined;
  return ["gbrain_files_in_use", "EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(cause?.code ?? "");
};

/**
 * After a restore that failed: when what stopped it is the person's to clear (a held file, a linked brain), the marker
 * stays waiting and the answer is what to add to the error. null for any other failure; the caller decides then.
 */
export async function keepMarkerWaiting(ctx: Ctx, backup: GbrainBackup, error: unknown): Promise<string | null> {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state !== "ok") return null;
  // Why an earlier try stopped is not carried over to this one
  const marker = { ...read.value, isWaitingForHolder: undefined, linkedBrain: undefined, isWaitingForMoveBack: undefined };
  // Asked again: a disk that goes out while the restore runs ends in a plain file error
  const linked = error instanceof LinkedBrainError ? error : linkedBrainTrouble(backup.manifest.brainDir);
  if (linked) {
    writeJsonAtomic(gbrainUpdateMarkerPath(ctx), { ...marker, linkedBrain: { problem: linked.problem, reason: linked.message } });
    return "";
  }
  if (!isHeldFile(error)) return null;
  writeJsonAtomic(gbrainUpdateMarkerPath(ctx), { ...marker, isWaitingForHolder: true });
  const holders = await fileHolders([backup.manifest.globalDir, backup.manifest.brainDir]);
  return `; ${holders.length ? `held by ${holders.join(", ")}` : "a program holds its files"}: close it, then start GBrain-Dock again`;
}

/** A new update would write its own journal over the one a recovery is waiting on; a move would be undone by it. */
export function refuseWhileRecoveryWaits(ctx: Pick<Ctx, "stateDir">): void {
  const held = heldRecoveryReason(ctx);
  if (held) throw new DockError("restore_needed", held, "clear what it names, then start gbrain-dock again; or restore a backup in the settings, which gives that recovery up");
}

/** The half-made brain of an unfinished restore or move comes first: the update's journal waits, and holds the server. */
export function waitForMoveBack(ctx: Pick<Ctx, "stateDir">): void {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state === "ok") writeJsonAtomic(gbrainUpdateMarkerPath(ctx), { ...read.value, isWaitingForMoveBack: true });
}

/** After a job: its journal goes, unless one still waits (that is what the next start recovers from). */
export function settleMarker(ctx: Pick<Ctx, "stateDir">, outcome: GbrainUpdateResult): GbrainUpdateResult {
  if (heldRecoveryReason(ctx)) return { ...outcome, ...waitingFields(ctx) };
  rmSync(gbrainUpdateMarkerPath(ctx), { force: true });
  return outcome;
}

/** What the screen says about a waiting marker; nothing when none waits. */
export function waitingFields(ctx: Pick<Ctx, "stateDir">): Pick<GbrainUpdateResult, "isWaitingForHolder" | "linkedBrainProblem"> {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state !== "ok") return {};
  const linked = read.value.linkedBrain as { problem?: LinkedBrainProblem } | undefined;
  return { ...(read.value.isWaitingForHolder === true && { isWaitingForHolder: true }), ...(linked && { linkedBrainProblem: linked.problem }) };
}

/** After a backup that failed and was removed; one that still holds the package keeps its marker. */
export function clearMarkerOfRemovedBackup(ctx: Ctx): void {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state === "ok" && !existsSync(String(read.value.backupDir))) clearInProgressMarker(ctx);
}
