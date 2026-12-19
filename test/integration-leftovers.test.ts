import { afterEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realProcessOps } from "../src/serve/proc.ts";
import { processesLeftIn } from "./integration-leftovers.ts";

const scratchHomes: string[] = [];
const startedPids: number[] = [];

afterEach(async () => {
  for (const pid of startedPids.splice(0)) if (realProcessOps.isAlive(pid)) await realProcessOps.killTree(pid);
  for (const home of scratchHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** A long-lived process that carries the scratch home in its command line, like the supervisor the end-to-end test starts. */
function startProcessInHome(home: string): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", home], { stdio: "ignore", detached: true });
  child.unref();
  startedPids.push(child.pid!);
  return child.pid!;
}

test("the leftover check lists a live process of the scratch home, by pid or by command line, and nothing once it is gone", async () => {
  const home = mkdtempSync(join(tmpdir(), "gbdi-leftover-"));
  scratchHomes.push(home);
  const pid = startProcessInHome(home);
  expect(await processesLeftIn(home, [])).toContain(pid);
  expect(await processesLeftIn(join(home, "other"), [pid])).toEqual([pid]);

  await realProcessOps.killTree(pid);
  expect(await processesLeftIn(home, [pid, null, undefined])).toEqual([]);
});
