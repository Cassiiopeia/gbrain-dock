// #249: an update or rollback never ends a process it did not start (stale or reused PIDs, other tools' sessions).

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { globalFolderSessionsHold, findSessionsFromFolder } from "../src/serve/global-folder-sessions.ts";
import { endIfExpected, findRealDescendants, isGbrainDockProcess, realProcessOps, type ProcessOps, type ProcessRow } from "../src/serve/proc.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const SELF_PID = 100;

describe("which processes count as descendants", () => {
  test("a child that started before its parent (stale parent link of a reused PID) is not ended", () => {
    const rows: ProcessRow[] = [
      { pid: 10, parentPid: 1, startedAtMs: 5_000 },
      { pid: 11, parentPid: 10, startedAtMs: 6_000 },
      { pid: 12, parentPid: 10, startedAtMs: 1_000 },
      { pid: 13, parentPid: 11, startedAtMs: 7_000 },
    ];
    expect(findRealDescendants(rows, 10, SELF_PID)).toEqual([13, 11]);
  });

  test("this process and everything below it are never listed", () => {
    const rows: ProcessRow[] = [
      { pid: 10, parentPid: 1, startedAtMs: null },
      { pid: SELF_PID, parentPid: 10, startedAtMs: null },
      { pid: 101, parentPid: SELF_PID, startedAtMs: null },
      { pid: 11, parentPid: 10, startedAtMs: null },
    ];
    expect(findRealDescendants(rows, 10, SELF_PID)).toEqual([11]);
  });
});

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

  test("an unreadable command line is treated as not verified", async () => {
    const { proc, ended } = fakeProc(null);
    expect((await endIfExpected(proc, 4242, isGbrainDockProcess, "the old gbrain-dock")).ended).toBe(false);
    expect(ended).toEqual([]);
  });

  test("a gbrain-dock command line is ended", async () => {
    const { proc, ended } = fakeProc("C:\\Users\\a\\AppData\\Local\\GBrain-Dock\\gbrain-dock.old.exe update-run");
    expect((await endIfExpected(proc, 4242, isGbrainDockProcess, "the old gbrain-dock")).ended).toBe(true);
    expect(ended).toEqual([4242]);
  });

  test("a real unrelated process survives a rollback cleanup", async () => {
    const dummy = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 120000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    try {
      const verifiedEnd = await endIfExpected(realProcessOps, dummy.pid, isGbrainDockProcess, "the gbrain-dock supervisor");
      expect(verifiedEnd.ended).toBe(false);
      expect(realProcessOps.isAlive(dummy.pid)).toBe(true);
    } finally {
      dummy.kill();
    }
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

describe("an automatic gbrain update waits for programs running from bun's global folder", () => {
  const ctx = homeWithGbrain();
  const folder = join(ctx.home, ".bun", "install", "global");
  const sessionLine = (pid: number, name: string) => ({ pid, commandLine: `${process.execPath} ${folder}/node_modules/${name}/src/cli.ts serve` });

  test("a running tool from that folder holds it; this process and the managed server do not", () => {
    const rows = [sessionLine(500, "gbrain"), sessionLine(501, "@scope/pi"), sessionLine(SELF_PID, "gbrain"), { pid: 600, commandLine: "/usr/bin/vim notes.md" }];
    expect(findSessionsFromFolder(rows, folder, [SELF_PID, 500])).toEqual(["@scope/pi"]);
  });

  test("Windows paths with backslashes and other letter case still match", () => {
    const rows = [{ pid: 7, commandLine: "C:\\Users\\A\\.bun\\install\\global\\node_modules\\omp\\cli.js" }];
    expect(findSessionsFromFolder(rows, "c:\\users\\a\\.bun\\install\\global", [])).toEqual(["omp"]);
  });

  test("a process list that cannot be read defers the update", async () => {
    expect(await globalFolderSessionsHold(ctx, () => [SELF_PID], async () => null)).toContain("could not check");
  });

  test("nothing running from the folder lets the update go on", async () => {
    expect(await globalFolderSessionsHold(ctx, () => [SELF_PID], async () => [{ pid: 9, commandLine: "/usr/bin/vim" }])).toBeNull();
  });
});
