// What an update backs up before it touches anything: the database of a PostgreSQL brain, then the brain folder and the
// gbrain package. A migration cannot be undone in a PostgreSQL database, so without that backup the update does not run
// unless the person chooses it.

import { createBackup as createBrainBackup } from "../backup/create.ts";
import { BackupRefusal } from "../backup/refusal.ts";
import { inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { createBackup, writeInProgressMarker, type GbrainBackup, type GbrainPackageLocation, type GbrainUpdateResult } from "../core/gbrain-update.ts";

/** The database could not be backed up; reason is null when the dump itself failed. */
class DatabaseBackupError extends Error {
  constructor(readonly failure: NonNullable<GbrainUpdateResult["databaseBackup"]>, cause: unknown) {
    super(errorMessage(cause));
  }
}

/** The part of an `aborted` result that lets the screen say why and offer the update without a database backup. */
export const databaseBackupFailure = (e: unknown): Pick<GbrainUpdateResult, "databaseBackup"> => (e instanceof DatabaseBackupError ? { databaseBackup: e.failure } : {});

export async function backUpBeforeUpdate(ctx: Ctx, location: GbrainPackageLocation, gbrain: GbrainRunner, steps: string[], isDatabaseBackupSkipped: boolean): Promise<GbrainBackup> {
  if (inspectBrain(ctx).engine === "postgres") {
    if (isDatabaseBackupSkipped) steps.push("database backup skipped by the person");
    else steps.push(`database backup ${await backUpDatabase(ctx, gbrain)}`);
  }
  return createBackup(ctx, location, "update", (made) => writeInProgressMarker(ctx, made, "update"));
}

/** Dumped, counted and listed under Backups; this job already holds the server stopped. */
async function backUpDatabase(ctx: Ctx, gbrain: GbrainRunner): Promise<string> {
  try {
    return (await createBrainBackup(ctx, { runner: () => gbrain, runJob: (_label, run) => run() })).name;
  } catch (e) {
    throw new DatabaseBackupError(e instanceof BackupRefusal ? { reason: e.reason, values: e.values } : { reason: null, values: {} }, e);
  }
}
