// #249: an update or rollback never ends a process it did not start (stale or reused PIDs, other tools' sessions).

import { describe, expect, test } from "bun:test";
import { endIfExpected, isGbrainDockProcess, realProcessOps, type ProcessOps } from "../src/serve/proc.ts";


describe("ending a recorded PID", () => {
  const fakeProc = (cmdline: string | null) => {
    const ended: number[] = [];
    const proc: ProcessOps = { isAlive: () => true, commandLine: async () => cmdline, killTree: async (pid) => void ended.push(pid) };
    return { proc, ended };
  };

  test("another program on a reused PID is left alone and the log says why", async () => {
    const { proc, ended } = fakeProc("/opt/homebrew/bin/omp --resume");
    const verifiedEnd = await endIfExpected(proc, 4242, isGbrainDockProcess, "the gbrain-dock supervisor");
    expect(ended).toEqual([]);
    expect(verifiedEnd.note).toContain("not the gbrain-dock supervisor");
  });

});

describe("ending a process tree", () => {
  test("the process and its real child end, a bystander started next to them survives", async () => {
    const sleeper = "setTimeout(() => {}, 120000)";
    const parentScript = `const c = Bun.spawn([process.execPath, "-e", ${JSON.stringify(sleeper)}]); console.log(c.pid); ${sleeper}`;
    const parent = Bun.spawn([process.execPath, "-e", parentScript], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const bystander = Bun.spawn([process.execPath, "-e", sleeper], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    try {
      const reader = parent.stdout.getReader();
      const childPid = Number(new TextDecoder().decode((await reader.read()).value).trim());
      expect(realProcessOps.isAlive(childPid)).toBe(true);
      await realProcessOps.killTree(parent.pid);
      expect(realProcessOps.isAlive(parent.pid)).toBe(false);
      expect(realProcessOps.isAlive(childPid)).toBe(false);
      expect(realProcessOps.isAlive(bystander.pid)).toBe(true);
    } finally {
      bystander.kill();
      parent.kill();
    }
  });
});
