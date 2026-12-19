// Processes the end-to-end run leaves behind: swept before a run (a killed `bun test` never runs its teardown) and checked after it.

import { listProcessCommandLines, realProcessOps } from "../src/serve/proc.ts";

/** `... serve --home <tmp>/gbdi-XXXX`: the supervisor the integration test starts in its scratch home. */
const SCRATCH_SUPERVISOR = /\bserve\s+--home\s+\S*[\\/]gbdi-/;

/** Ends scratch supervisors an earlier run left; the run lock means no other run can own them now. Returns the pids it ended. */
export async function sweepScratchSupervisors(): Promise<number[]> {
  const rows = (await listProcessCommandLines()) ?? [];
  const ended: number[] = [];
  for (const row of rows) {
    if (row.pid === process.pid || !SCRATCH_SUPERVISOR.test(row.commandLine)) continue;
    await realProcessOps.killTree(row.pid);
    ended.push(row.pid);
  }
  return ended;
}

/** Live processes of one run: the known pids (supervisor, gbrain server, test children) and anything with its scratch home in the command line. */
export async function processesLeftIn(home: string, knownPids: (number | null | undefined)[]): Promise<number[]> {
  const rows = (await listProcessCommandLines()) ?? [];
  const left = new Set<number>(knownPids.filter((pid): pid is number => !!pid && pid !== process.pid && realProcessOps.isAlive(pid)));
  for (const row of rows) if (row.pid !== process.pid && row.commandLine.includes(home)) left.add(row.pid);
  return [...left];
}

/** Last resort when the test process itself ends (exit, Ctrl-C, termination): a synchronous hard kill of what this run started. */
export function killOnProcessEnd(pids: () => (number | null | undefined)[]): void {
  const killAll = () => {
    for (const pid of pids()) {
      if (!pid || pid === process.pid) continue;
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  };
  process.once("exit", killAll);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      killAll();
      process.exit(1);
    });
  }
}
