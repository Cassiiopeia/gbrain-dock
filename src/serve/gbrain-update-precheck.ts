// Before an update stops anything: can bun fetch the target and every package it needs? A target that cannot be installed
// (a package missing from the registry or mirror, a blocked or slow network) ends the update as `aborted` with the server untouched.
// A manual Update also asks first when an AI tool called gbrain a moment ago.

import { gbrainEnv, type Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { unfinishedMoveBackHold } from "../database/move-back-journal.ts";
import { QUIET_MS } from "./quiet.ts";
import { checkGbrainInstallable, locateGbrainPackage, realExec, type ExecFn, type GbrainBuild, type GbrainUpdateResult, type LatestGbrain } from "../core/gbrain-update.ts";

/** isBusyConfirmed: a manual Update the person confirmed although an AI tool used gbrain a moment ago. */
export interface UpdateRequest {
  trigger: "manual" | "auto";
  force?: boolean;
  isBusyConfirmed?: boolean;
  /** The person chose to update a PostgreSQL brain without a database backup (manual only). */
  isDatabaseBackupSkipped?: boolean;
}

/** What one update job needs, gathered before anything starts. */
export interface UpdateJob {
  token: string;
  bun: string;
  latest: LatestGbrain;
  spec: string;
  from: (GbrainBuild & { ref: string | null }) | null;
  harnessBefore: string;
  /** The user pressed Update (not the automatic check): a finished update records that gbrain-dock manages this gbrain. */
  isUserRequested: boolean;
  isDatabaseBackupSkipped: boolean;
}

/** null: the target can be installed; otherwise the `aborted` result to record. */
export async function abortedIfNotInstallable(ctx: Ctx, job: UpdateJob, deps: { exec?: ExecFn; log: (line: string) => void }): Promise<GbrainUpdateResult | null> {
  const location = locateGbrainPackage(ctx);
  // No global package: runUpdate reports that itself
  if (!location) return null;
  try {
    await checkGbrainInstallable(location, job.spec, { bun: job.bun, env: gbrainEnv(ctx, { BUN_BE_BUN: "1" }), exec: deps.exec ?? realExec });
    return null;
  } catch (e) {
    // The update ends here with the server untouched; the result says why and the automatic check tries again later
    const reason = errorMessage(e);
    const target = job.latest.version ?? job.latest.commit;
    deps.log(`gbrain update to ${target} cannot be installed now: ${reason}`);
    const kept = job.from?.version ?? "the installed version";
    return {
      action: "update",
      state: "aborted",
      from: job.from ? { version: job.from.version, commit: job.from.commit } : null,
      to: { version: job.latest.version, commit: job.latest.commit },
      at: ctx.now().toISOString(),
      error: `${reason}; gbrain ${kept} stays installed and the server was not stopped`,
      steps: [`install check failed: ${reason}`],
    };
  }
}

/** A half-undone restore or move: an update or rollback would work on a half-made brain and prune the good backups. */
export function refuseWhileBrainHalfMade(ctx: Ctx): void {
  const reason = unfinishedMoveBackHold(ctx)?.message ?? null;
  if (reason) throw new DockError("recovery_required", reason);
}

/** A manual Update has no quiet gate; it asks once when an AI tool called gbrain in the last minutes (the install stops the server for a moment). */
export function refuseUnconfirmedWhileToolInUse(ctx: Ctx, request: UpdateRequest, lastToolCallAt?: () => number | null): void {
  if (request.trigger !== "manual" || request.isBusyConfirmed) return;
  const lastCall = lastToolCallAt?.() ?? null;
  if (lastCall === null || ctx.now().getTime() - lastCall >= QUIET_MS) return;
  throw new DockError("tool_in_use", "an AI tool called gbrain in the last few minutes, and the update stops the gbrain server for a moment; ask again with confirmation to update now", "gbrain-dock gbrain-update --apply --even-if-busy");
}
