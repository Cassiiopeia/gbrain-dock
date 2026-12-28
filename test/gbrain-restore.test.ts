// Putting a backup back when something goes wrong: a delete or a move fails, the live brain is missing, the backup
// cannot be read. Whatever fails, a whole copy of the brain stays.

import { writeDatabaseFiles } from "./gbrain-update-fixtures.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { copyDir, createBackup, isUsableBrain, locateGbrainPackage, restoreBackup } from "../src/core/gbrain-update.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";

/** A temp home with a brain, a gbrain package and one backup of both; the live brain is changed afterwards. */
async function backedUp() {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-restore-"));
  const pkg = join(home, ".bun", "install", "global", "node_modules", "gbrain");
  mkdirSync(join(pkg, "src"), { recursive: true });
  writeFileSync(join(pkg, "src", "cli.ts"), "// old");
  const brain = join(home, ".gbrain");
  mkdirSync(join(brain, "brain.pglite"), { recursive: true });
  writeFileSync(join(brain, "config.json"), JSON.stringify({ engine: "pglite" }));
  writeDatabaseFiles(join(brain, "brain.pglite"));
  const data = join(brain, "brain.pglite", "data");
  writeFileSync(data, "backed-up");
  const ctx: Ctx = makeCtx({ home, env: { ...process.env, BUN_INSTALL: join(home, ".bun") } });
  const backup = await createBackup(ctx, locateGbrainPackage(ctx)!, "update");
  mkdirSync(join(pkg, "src"), { recursive: true });
  writeFileSync(join(pkg, "src", "cli.ts"), "// new");
  writeFileSync(data, "live");
  const read = () => readFileSync(data, "utf8");
  const cli = () => readFileSync(join(pkg, "src", "cli.ts"), "utf8");
  const asides = () => readdirSync(home).filter((name) => name.includes("gbrain-dock-replaced"));
  return { ctx, backup, brain, read, cli, asides };
}

const runner = (listExitCode = 0): GbrainRunner => ({
  locate: () => ({ bun: "bun", cli: "cli.ts" }),
  run: async (args: string[]) => ({ exitCode: args[0] === "list" ? listExitCode : 0, stdout: "", stderr: "", json: { sources: [] }, timedOut: false }),
});

describe("restore", () => {

  test("a failed copy of the brain puts package and brain back", async () => {
    const { ctx, backup, read, cli, asides } = await backedUp();
    const copy = (from: string, to: string) => {
      if (from.endsWith("brain")) throw new Error("ENOSPC");
      copyDir(from, to);
    };
    await expect(restoreBackup(ctx, backup, { gbrain: runner(), copy })).rejects.toThrow("ENOSPC");
    expect([read(), cli(), asides().length]).toEqual(["live", "// new", 0]);
    expect(isUsableBrain(join(backup.dir, "brain"))).toBe(true);
  });

  // Windows needs a privilege for links
});
