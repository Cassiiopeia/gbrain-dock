// Data safety: an uninstall asked for everything still never touches a brain or documents folder gbrain-dock did not create.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { uninstallCommand } from "../src/commands/uninstall.ts";
import { startAction } from "../src/core/action-log.ts";
import { defaultDocsFolderPath } from "../src/core/docs-default.ts";
import { serverLayout } from "../src/database/private-server-layout.ts";
import { tempCtx } from "./engine-helpers.ts";

test("the user's own brain and documents are not deleted, whatever the options ask", async () => {
  const ctx = { ...tempCtx({ apply: true }), isolated: false };
  const brainDir = join(ctx.gbrainHome, ".gbrain");
  const documentsDir = defaultDocsFolderPath(ctx);
  for (const dir of [brainDir, documentsDir]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "page.md"), "# written by the user");
  }
  const removed: string[] = [];
  await uninstallCommand(
    ctx,
    { command: "uninstall", positionals: [], flags: { "remove-data": true, "remove-brain": true, "remove-ollama": true } },
    {
      platform: "darwin",
      removeHarness: async () => {},
      stopServe: async () => {},
      stopProcesses: async () => {},
      removeDir: (dir) => void removed.push(dir),
      reg: async () => ({ code: 0, stdout: "" }),
      plan: { freeBytes: () => null },
      leftovers: { exists: () => false, processes: async () => [] },
    },
  );
  // Inside or equal to: ".gbrain-dock" only starts with the text ".gbrain", it is not inside it
  const isInside = (dir: string, parent: string) => dir === parent || dir.startsWith(parent + sep);
  expect(removed.some((dir) => isInside(dir, ctx.stateDir))).toBe(true);
  expect(removed.filter((dir) => isInside(dir, brainDir) || isInside(dir, documentsDir))).toEqual([]);
  expect(existsSync(join(brainDir, "page.md")) && existsSync(join(documentsDir, "page.md"))).toBe(true);
});

test("Dock's database is dumped after Dock stopped writing, and its folder stays when a stop fails", async () => {
  const run = async (isStopRefused: boolean) => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    const layout = serverLayout(ctx);
    mkdirSync(layout.data, { recursive: true });
    writeFileSync(join(layout.data, "PG_VERSION"), "17");
    writeFileSync(layout.record, JSON.stringify({ port: 55432 }));
    const steps: string[] = [];
    const result = await uninstallCommand(
      ctx,
      { command: "uninstall", positionals: [], flags: { "remove-data": true, "remove-brain": true } },
      {
        platform: "darwin",
        removeHarness: async () => {},
        stopServe: async () => {
          steps.push("stop");
          if (isStopRefused) throw new Error("did not stop in time");
        },
        backUpDatabase: async () => void steps.push("dump"),
        stopProcesses: async () => {},
        removeDir: (dir) => void (dir === layout.dataRoot && steps.push("delete database")),
        reg: async () => ({ code: 0, stdout: "" }),
        plan: { freeBytes: () => null },
        leftovers: { exists: () => false, processes: async () => [] },
      },
    );
    return { steps, problems: (result.data as { problems: string[] }).problems };
  };
  expect((await run(false)).steps).toEqual(["stop", "dump", "delete database"]);
  const refused = await run(true);
  expect(refused.steps).toEqual(["stop", "dump"]);
  expect(refused.problems.join()).toContain("database folder");
});

test("the job that removed the logs does not bring the folder back with its last line", () => {
  const ctx = tempCtx();
  const backups = join(ctx.stateDir, "backups");
  mkdirSync(backups, { recursive: true });
  const job = startAction(ctx, "cli.uninstall");
  for (const name of readdirSync(ctx.stateDir)) if (name !== "backups") rmSync(join(ctx.stateDir, name), { recursive: true });
  job.done();
  expect(readdirSync(ctx.stateDir)).toEqual(["backups"]);
});
