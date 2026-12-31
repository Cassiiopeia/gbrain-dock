// The Update button while a restore waits on a failed upgrade: install the newer gbrain and run the restore's steps
// with it. No health check or rollback of an ordinary update: the steps passing is the check, the copies the way back.

import { rmSync } from "node:fs";
import { join } from "node:path";
import { finishDamagedRestore } from "../backup/damaged-restore.ts";
import { copyBeforeRepair, keepRepair, revertRepair, writeRepairJournal } from "../backup/restore-repair.ts";
import { requireHarnessReconnected } from "../commands/brain.ts";
import { issueMcpToken } from "../commands/setup-brain.ts";
import { brainDir } from "../core/brain.ts";
import { gbrainEnv, type Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { createBackup, installGbrainRef, otherGlobalDependencies, realExec, recordGbrainUpdate, type ExecFn, type GbrainPackageLocation, type GbrainUpdateResult } from "../core/gbrain-update.ts";
import { readPendingRestore, writePendingRestore } from "../core/pending-restore.ts";
import { connectMovedBrain } from "../database/move-back-connection.ts";
import type { UpdateJob } from "./gbrain-update-precheck.ts";

export interface RestoreUpdateDeps {
  runner: (ctx: Ctx) => GbrainRunner;
  exec?: ExecFn;
}

export async function updateOverOwedRestore(ctx: Ctx, job: UpdateJob, location: GbrainPackageLocation, deps: RestoreUpdateDeps): Promise<GbrainUpdateResult> {
  const steps: string[] = [];
  const result = (state: GbrainUpdateResult["state"], error: string | null): GbrainUpdateResult => ({ action: "update", state, from: job.from ? { version: job.from.version, commit: job.from.commit } : null, to: { version: job.latest.version, commit: job.latest.commit }, at: ctx.now().toISOString(), error, steps });
  let packageBackup = "";
  try {
    // Copies (database, brain folder) > package moved aside, journal on disk > install > the restore's own steps
    await copyBeforeRepair(ctx);
    const backup = await createBackup(ctx, location, "update", (made) => writeRepairJournal(ctx, { packageBackup: (packageBackup = made.dir), globalDir: location.globalDir }));
    const env = gbrainEnv(ctx, { BUN_BE_BUN: "1" });
    const version = await installGbrainRef(location, job.spec, { bun: job.bun, env, exec: deps.exec ?? realExec, otherDependencies: otherGlobalDependencies(join(backup.dir, "package")) });
    steps.push(`installed ${version}`);
    await finishDamagedRestore(ctx, { runner: deps.runner });
    steps.push("restore steps passed");
    keepRepair(ctx);
    rmSync(backup.dir, { recursive: true, force: true });
    recordGbrainUpdate(ctx, { ref: job.latest.ref, commit: job.latest.commit, version, installedAt: ctx.now().toISOString() }, true);
  } catch (error) {
    // Back to the gbrain and the brain from before; the screen shows why this version did not do either
    const reason = errorMessage(error);
    steps.push(`failed: ${reason}`);
    try {
      if (!(await revertRepair(ctx)) && packageBackup) rmSync(packageBackup, { recursive: true, force: true });
    } catch (again) {
      // The journal stays: the server is held and the next start puts things back
      return result("failed", `${reason}; ${errorMessage(again)}`);
    }
    const owed = readPendingRestore(ctx);
    if (owed && !("unreadableFile" in owed)) writePendingRestore(brainDir(ctx), { ...owed, failure: reason, isUpgradeFailed: true });
    return result("rolled_back", reason);
  }
  const runner = deps.runner(ctx);
  await connectMovedBrain(ctx, { issueToken: () => issueMcpToken(ctx, runner), reconnectTools: () => requireHarnessReconnected(ctx) });
  return result("updated", null);
}
