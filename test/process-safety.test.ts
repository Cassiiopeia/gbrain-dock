// #249: an update or rollback never ends a process it did not start (stale or reused PIDs, other tools' sessions).

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { brainConfigPath } from "../src/core/brain.ts";
import { exclusive, finishCutSwap, followPort, isOwnServerUrl } from "../src/database/private-server.ts";
import { serverLayout } from "../src/database/private-server-layout.ts";
import { tempCtx } from "./engine-helpers.ts";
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

describe("Dock's own database server", () => {
  test("two tasks of one Dock take turns, and a lock taken over by another command stays", async () => {
    const layout = serverLayout(tempCtx());
    const seen: string[] = [];
    const task = (name: string) =>
      exclusive(layout, async () => {
        seen.push(`${name} in`);
        // Longer than Windows takes to say who holds a lock
        await Bun.sleep(name === "setup" ? 4000 : 100);
        seen.push(`${name} out`);
      });
    await Promise.all([task("setup"), task("start")]);
    expect(seen).toEqual(["setup in", "setup out", "start in", "start out"]);
    await exclusive(layout, async () => writeFileSync(layout.lock, "999999"));
    expect(readFileSync(layout.lock, "utf8")).toBe("999999");
  }, 30_000);

  test("a cut folder switch is finished only by the holder of the database lock", async () => {
    const ctx = tempCtx();
    const layout = serverLayout(ctx);
    // Cut between the two renames: the database in use has moved, the checked copy still waits
    const plan = { data: layout.data, dataStage: `${layout.data}.restoring`, dataKept: `${layout.dataRoot}-broken`, brain: `${ctx.home}/none`, brainStage: `${ctx.home}/none.restoring`, brainAside: `${ctx.home}/none.aside` };
    mkdirSync(plan.dataStage, { recursive: true });
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(join(ctx.stateDir, "restore-swap.json"), JSON.stringify(plan));
    let release = () => {};
    const holder = exclusive(layout, () => new Promise<void>((done) => (release = done)));
    const finishing = finishCutSwap(ctx);
    await Bun.sleep(200);
    expect(existsSync(plan.data)).toBe(false);
    release();
    await Promise.all([holder, finishing]);
    expect(existsSync(plan.data)).toBe(true);
  });

  test("a brain on any database of the server, also named localhost, is its own and follows a new port", () => {
    const ctx = tempCtx();
    const layout = serverLayout(ctx);
    mkdirSync(layout.dataRoot, { recursive: true });
    mkdirSync(dirname(brainConfigPath(ctx)), { recursive: true });
    writeFileSync(layout.record, JSON.stringify({ port: 55432 }));
    const address = () => JSON.parse(readFileSync(brainConfigPath(ctx), "utf8")).database_url as string;
    writeFileSync(brainConfigPath(ctx), JSON.stringify({ database_url: "postgresql://gbrain@localhost:55432/gbrain_20261224" }));
    expect(isOwnServerUrl(ctx, address())).toBe(true);
    followPort(ctx, 55432, 55433);
    expect(address()).toBe("postgresql://gbrain@localhost:55433/gbrain_20261224");
    writeFileSync(brainConfigPath(ctx), JSON.stringify({ database_url: "postgresql://me@db.example.test:55432/gbrain" }));
    followPort(ctx, 55432, 55433);
    expect(address()).toBe("postgresql://me@db.example.test:55432/gbrain");
  });
});
