// Ends the gbrain commands a dead Dock left running, before the brain is opened, resumed or restored.

import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { forgetGbrainRun, listGbrainRuns } from "../core/gbrain-runs.ts";
import { isDockCommand, realProcessOps, type ProcessOps } from "./proc.ts";

const EXIT_WAIT_MS = 15_000;
const POLL_MS = 100;

/** Returns the pids it ended. Throws when one will not die: the brain must not be touched next to a writer. */
export async function endOrphanGbrainRuns(ctx: Pick<Ctx, "stateDir">, proc: ProcessOps = realProcessOps): Promise<number[]> {
  const ended: number[] = [];
  for (const run of listGbrainRuns(ctx)) {
    // A living owner is still using its child (another gbrain-dock command running now); a reused pid is no owner
    if (run.ownerPid === process.pid || (proc.isAlive(run.ownerPid) && isDockCommand(await proc.commandLine(run.ownerPid)))) continue;
    if (proc.isAlive(run.pid) && (await proc.commandLine(run.pid))?.includes(run.cli)) {
      await proc.killTree(run.pid);
      const deadline = Date.now() + EXIT_WAIT_MS;
      while (proc.isAlive(run.pid) && Date.now() < deadline) await Bun.sleep(POLL_MS);
      if (proc.isAlive(run.pid)) throw new DockError("internal", `a gbrain command from an earlier start is still running (pid ${run.pid}); end it and start again`);
      ended.push(run.pid);
    }
    forgetGbrainRun(ctx, run.pid);
  }
  return ended;
}
