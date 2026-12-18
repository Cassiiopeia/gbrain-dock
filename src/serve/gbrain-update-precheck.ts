// Before an update stops anything: can bun fetch the target and every package it needs? A target that cannot be installed
// (a package missing from the registry or mirror, a blocked or slow network) ends the update as `aborted` with the server untouched.

import { gbrainEnv, type Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { checkGbrainInstallable, locateGbrainPackage, realExec, type ExecFn, type GbrainBuild, type GbrainUpdateResult, type LatestGbrain } from "../core/gbrain-update.ts";

/** What one update job needs, gathered before anything starts. */
export interface UpdateJob {
  token: string;
  bun: string;
  latest: LatestGbrain;
  spec: string;
  from: (GbrainBuild & { ref: string | null }) | null;
  harnessBefore: string;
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
