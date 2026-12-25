// What an update backs up before it touches anything: the database of a PostgreSQL brain, then the brain folder and the
// gbrain package. A migration cannot be undone in a PostgreSQL database, so no backup of it means no update.

import { createBackup as createBrainBackup } from "../backup/create.ts";
import { inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { createBackup, writeInProgressMarker, type GbrainBackup, type GbrainPackageLocation } from "../core/gbrain-update.ts";

export async function backUpBeforeUpdate(ctx: Ctx, location: GbrainPackageLocation, gbrain: GbrainRunner, steps: string[]): Promise<GbrainBackup> {
  // Dumped, counted and listed under Backups; this job already holds the server stopped
  if (inspectBrain(ctx).engine === "postgres") {
    const { name } = await createBrainBackup(ctx, { runner: () => gbrain, runJob: (_label, run) => run() });
    steps.push(`database backup ${name}`);
  }
  return createBackup(ctx, location, "update", (made) => writeInProgressMarker(ctx, made, "update"));
}
