// A newer gbrain tried over a restore whose upgrade keeps failing. It upgrades the database in place, so the database
// folder, the brain folder and the gbrain package are copied first and a journal says to put them back: when the
// restore's steps still fail, or when the try is cut off. The copies stay until the journal is gone.

import { chmodSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { brainFolderToReplace } from "../core/linked-brain.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { copyBrainFolder } from "../core/gbrain-backup.ts";
import { copyDir } from "../core/gbrain-restore.ts";
import type { GbrainPackageLocation } from "../core/gbrain-update.ts";
import { m } from "../core/i18n.ts";
import { hasRepairJournal, repairJournalPath } from "../core/pending-restore.ts";
import { measureFolder } from "../onboarding/brain-discovery.ts";
import { serverLayout } from "../database/private-server-layout.ts";
import { switchFolders } from "../database/private-server-swap.ts";
import { finishCutSwap, stopPrivateServer } from "../database/private-server.ts";
import { freeBytesAt } from "../uninstall/backup.ts";

const SPACE_MARGIN_BYTES = 200 * 1024 * 1024;

export interface RepairJournal {
  /** The folder the gbrain package was moved into before the install */
  packageBackup: string;
  globalDir: string;
}

function folders(ctx: Ctx) {
  const data = serverLayout(ctx).data;
  const brain = brainFolderToReplace(ctx).folder;
  return { data, dataCopy: `${data}.before-update`, brain, brainCopy: `${brain}.before-update` };
}

/** Refused before anything starts: a try that runs out of room halfway could not put things back either. */
export function assertRoomToRepair(ctx: Ctx, location: GbrainPackageLocation, freeBytes: (path: string) => number | null = freeBytesAt): void {
  const { data, brain } = folders(ctx);
  // Copies a cut try left before its journal: they would be counted against the room
  if (!hasRepairJournal(ctx)) removeCopies(ctx);
  const size = (path: string) => (existsSync(path) ? measureFolder(path).sizeBytes : 0);
  // The copies, and the second set that putting them back stages
  const needed = 2 * size(data) + 3 * size(brain) + 2 * size(location.globalDir) + SPACE_MARGIN_BYTES;
  const free = Math.min(...[data, brain].map((path) => freeBytes(path) ?? Infinity));
  if (free < needed) throw new DockError("bad_request", m("rare.restoreUpdateNoSpace", { needed: String(Math.ceil(needed / 1e6)), free: String(Math.floor(free / 1e6)) }));
}

function removeCopies(ctx: Ctx): void {
  const { dataCopy, brainCopy } = folders(ctx);
  for (const path of [dataCopy, brainCopy]) rmSync(path, { recursive: true, force: true });
}

/** The database is stopped first: a running one is not copied whole. */
export async function copyBeforeRepair(ctx: Ctx): Promise<void> {
  await stopPrivateServer(ctx);
  removeCopies(ctx);
  const { data, dataCopy, brain, brainCopy } = folders(ctx);
  if (existsSync(data)) copyDir(data, dataCopy);
  // Everything but sockets: the record of the owed steps has to come back with the folder
  copyBrainFolder(brain, brainCopy, (_root, source) => !source.endsWith(".sock"));
}

export const writeRepairJournal = (ctx: Ctx, journal: RepairJournal) => writeJsonAtomic(repairJournalPath(ctx), journal);

/**
 * The try is over (kept or put back): the journal goes first, so nothing is put back from half-removed copies. A folder
 * that cannot be removed after that is only spare room.
 */
export function closeRepair(ctx: Ctx, packageBackup: string): void {
  rmSync(repairJournalPath(ctx), { force: true });
  try {
    removeCopies(ctx);
    rmSync(packageBackup, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    // Spare room only: the try is already closed
    process.stderr.write(`[restore repair] spare copy not removed : ${errorMessage(error)}\n`);
  }
}

/** Puts the database, the brain folder and gbrain back as they were; false when no try is open. Safe to run again. */
export async function revertRepair(ctx: Ctx): Promise<boolean> {
  const read = readJsonObject(repairJournalPath(ctx));
  if (read.state === "missing") return false;
  if (read.state !== "ok") throw new DockError("recovery_required", m("rare.restoreRecordUnreadable", { file: repairJournalPath(ctx) }));
  const journal = read.value as unknown as RepairJournal;
  await stopPrivateServer(ctx);
  await finishCutSwap(ctx);
  const kept = join(journal.packageBackup, "package");
  // Not there: the cut came before the package moved
  if (existsSync(kept)) {
    rmSync(journal.globalDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    copyDir(kept, journal.globalDir);
  }
  const { data, dataCopy, brain, brainCopy } = folders(ctx);
  const plan = { data, dataStage: `${data}.restoring`, dataKept: `${data}.failed-update`, brain, brainStage: `${brain}.restoring`, brainAside: `${brain}.failed-update` };
  for (const path of [plan.dataStage, plan.dataKept, plan.brainStage, plan.brainAside]) rmSync(path, { recursive: true, force: true });
  if (existsSync(dataCopy)) {
    copyDir(dataCopy, plan.dataStage);
    // PostgreSQL refuses a data folder others may read
    chmodSync(plan.dataStage, 0o700);
  }
  if (existsSync(brainCopy)) copyDir(brainCopy, plan.brainStage);
  switchFolders(ctx, plan);
  for (const path of [plan.dataKept, plan.brainAside]) rmSync(path, { recursive: true, force: true });
  closeRepair(ctx, journal.packageBackup);
  return true;
}
