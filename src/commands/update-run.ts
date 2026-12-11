// gbrain-dock update-run: internal. Started by `gbrain-dock serve` from gbrain-dock.old.exe after it swapped the files for a self update;
// carries out <stateDir>\run\update-job.json (start the new gbrain-dock, verify it, roll back when it is not healthy).
// Not meant to be run by hand: it does nothing without a job file.

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { runUpdateHelper, type HelperDeps } from "../serve/update-helper.ts";
import { readUpdateJob, updateJobPath } from "../serve/update-job.ts";

export async function updateRunCommand(ctx: Ctx, _args: ParsedArgs, deps: HelperDeps = {}): Promise<CommandResult> {
  const job = readUpdateJob(updateJobPath(ctx));
  if (!job) throw new DockError("no_update_job", `no update job at ${updateJobPath(ctx)}; gbrain-dock update-run is started by gbrain-dock serve`, "to update, run: gbrain-dock update --apply");
  const result = await runUpdateHelper(ctx, job, deps);
  return ok("update-run", result.outcome, result, { apply: true });
}
