// The rollback job: back up what is there now, put the newest usable backup back, start and verify it. A current brain
// that can be read is restored again when that fails.

import { dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { writeJsonAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import {
  canReadBrain, clearInProgressMarker, createBackup, discardCopy, isUsableBrain, keepMarkerWaiting, locateGbrainPackage, pruneBackups,
  readInstalledGbrain, restoreBackup, writeInProgressMarker, writeVersionRecord, KEEP_BACKUPS,
  type GbrainBackup, type GbrainBuild, type GbrainPackageLocation, type GbrainUpdateResult,
} from "../core/gbrain-update.ts";
import { folderToReplace, linkedBrainMessage } from "../core/linked-brain.ts";
import type { VerifyInput } from "./gbrain-verify.ts";
import type { Phase } from "./gbrain-updater.ts";

/** What the job borrows from the updater. */
export interface RollbackSteps {
  runner: (ctx: Ctx) => GbrainRunner;
  setPhase: (phase: Phase, steps: string[]) => void;
  startAndVerify: (ctx: Ctx, input: VerifyInput, steps: string[]) => Promise<void>;
  restoreAfterFailure: (ctx: Ctx, backup: GbrainBackup, steps: string[], harnessBefore: string) => Promise<string | null>;
}

/** The package location a backup was taken from: <bun>/install/global. */
const locationOf = (globalDir: string): GbrainPackageLocation => ({ bunInstall: dirname(dirname(globalDir)), globalDir, packageDir: join(globalDir, "node_modules", "gbrain") });

export async function runRollback(
  run: RollbackSteps,
  ctx: Ctx,
  job: { token: string; target: GbrainBackup; from: (GbrainBuild & { ref: string | null }) | null; harnessBefore: string },
): Promise<GbrainUpdateResult> {
  const steps: string[] = [];
  const back = job.target.manifest.build;
  const result = (state: GbrainUpdateResult["state"], error: string | null): GbrainUpdateResult => ({ action: "rollback", state, from: job.from ? { version: job.from.version, commit: job.from.commit } : null, to: { version: back.version, commit: back.commit }, at: ctx.now().toISOString(), error, steps });
  // With no package installed, the backup names the place it goes back to.
  const location = locateGbrainPackage(ctx) ?? locationOf(job.target.manifest.globalDir);
  run.setPhase("backup", steps);
  let current: GbrainBackup;
  let isCurrentReadable = false;
  // Before the journal is rewritten: with the linked brain out of reach, a recovery that waits for it stays as it is
  const replaced = folderToReplace(job.target.manifest.brainDir);
  if (replaced.problem) return result("aborted", linkedBrainMessage(replaced.link, replaced.problem, replaced.target));
  try {
    // The current state becomes a backup too, so the rollback itself can be undone (and no data is lost).
    current = await createBackup(ctx, location, "rollback");
    // A current brain that cannot be read is kept, but never offered or put back.
    isCurrentReadable = isUsableBrain(join(current.dir, "brain")) && (await canReadBrain(ctx, run.runner(ctx)));
    writeJsonAtomic(join(current.dir, "manifest.json"), { ...current.manifest, isBrainReadable: isCurrentReadable });
    // Cut off mid-way, the next start puts back the readable current state, else the target
    writeInProgressMarker(ctx, isCurrentReadable ? current : job.target, "rollback");
    steps.push(`backup of the current state ${current.dir}`);
  } catch (e) {
    // Nothing moved yet.
    return result("aborted", `backup failed, nothing was changed: ${errorMessage(e)}`);
  }
  let isTargetInPlace = false;
  try {
    run.setPhase("restore", steps);
    const rebind = await restoreBackup(ctx, job.target, { gbrain: run.runner(ctx), onNotCompared: (path) => steps.push(`the pages could not be counted: the brain in use before stays at ${path}`) });
    isTargetInPlace = true;
    steps.push(`restored ${back.version ?? "previous"} from ${job.target.dir}${rebind ? ` (${rebind})` : ""}`);
    await run.startAndVerify(ctx, { ctx, expectedVersion: back.version, token: job.token, harnessBefore: job.harnessBefore }, steps);
    writeVersionRecord(ctx, { ref: back.ref ?? "unknown", commit: back.commit, version: back.version, installedAt: ctx.now().toISOString() });
    // The whole job passed: the used backup goes (marker first, so no start restores a half-deleted one).
    clearInProgressMarker(ctx);
    discardCopy(ctx, job.target.dir);
    pruneBackups(ctx, KEEP_BACKUPS);
  } catch (e) {
    // The previous version does not run: return to the state from before the rollback.
    const reason = errorMessage(e);
    steps.push(`failed: ${reason}`);
    // Nothing readable to go back to: whatever the restore put in place stays.
    if (!isCurrentReadable) {
      // Still not restored: said as such, so the screen keeps asking for the rollback
      if (!isTargetInPlace) steps.push(`restore failed: ${reason}`);
      const held = await keepMarkerWaiting(ctx, job.target, e);
      return result("failed", `${reason}${held ?? ""}`);
    }
    const restoreError = await run.restoreAfterFailure(ctx, current, steps, job.harnessBefore);
    return result("failed", restoreError ? `${reason}; ${restoreError}` : `${reason}; the state before the rollback was restored`);
  }
  run.setPhase("done", steps);
  return result("rollback_done", null);
}
