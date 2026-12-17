// Putting a backup back when something goes wrong: a delete or a move fails, the live brain is missing, the backup
// cannot be read. Whatever fails, a whole copy of the brain stays.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { copyDir, createBackup, disposableCopies, isUsableBrain, listBackups, locateGbrainPackage, removeDisposableCopies, restoreBackup } from "../src/core/gbrain-update.ts";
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
  test("a set-aside copy that cannot be deleted stays listed, and goes at a later start", async () => {
    const { ctx, backup, read, asides } = await backedUp();
    await restoreBackup(ctx, backup, {
      gbrain: runner(),
      remove: () => {
        throw new Error("EPERM");
      },
    });
    expect(read()).toBe("backed-up");
    expect(asides().length).toBe(1);
    expect(disposableCopies(ctx).length).toBe(2);
    expect(removeDisposableCopies(ctx).length).toBe(2);
    expect(asides()).toEqual([]);
  });

  test("nothing listed is deleted while no brain is in place", async () => {
    const { ctx, backup, brain, asides } = await backedUp();
    await restoreBackup(ctx, backup, {
      gbrain: runner(),
      remove: () => {
        throw new Error("EPERM");
      },
    });
    rmSync(join(brain, "config.json"));
    expect(removeDisposableCopies(ctx)).toEqual([]);
    expect(asides().length).toBe(1);
  });

  test("a failed move changes nothing", async () => {
    const { ctx, backup, read, cli, asides } = await backedUp();
    const move = async () => Promise.reject(new Error("EBUSY"));
    await expect(restoreBackup(ctx, backup, { gbrain: runner(), move })).rejects.toThrow("EBUSY");
    expect([read(), cli(), asides().length]).toEqual(["live", "// new", 0]);
  });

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

  test("a restored brain that cannot be read is taken out again; the backup stays", async () => {
    const { ctx, backup, read } = await backedUp();
    await expect(restoreBackup(ctx, backup, { gbrain: runner(1) })).rejects.toThrow("cannot be read");
    expect(read()).toBe("live");
    expect(listBackups(ctx).length).toBe(1);
  });

  test("a missing live brain is filled from the backup", async () => {
    const { ctx, backup, brain, read } = await backedUp();
    renameSync(brain, `${brain}.moved`);
    await restoreBackup(ctx, backup, { gbrain: runner() });
    expect(read()).toBe("backed-up");
  });

  test("status files alone are not a brain", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gbrain-dock-status-"));
    writeFileSync(join(dir, "serve-http-status-4701.json"), "{}");
    writeFileSync(join(dir, "update-check.stable.json"), "{}");
    expect(isUsableBrain(dir)).toBe(false);
  });

  // Windows needs a privilege for links
  test.skipIf(process.platform === "win32")("a relative link in a copy stays relative", () => {
    const root = mkdtempSync(join(tmpdir(), "gbrain-dock-link-"));
    mkdirSync(join(root, "from"));
    writeFileSync(join(root, "from", "a"), "a");
    symlinkSync("a", join(root, "from", "b"));
    copyDir(join(root, "from"), join(root, "to"));
    expect(readlinkSync(join(root, "to", "b"))).toBe("a");
    expect(existsSync(join(root, "to", "b"))).toBe(true);
  });
});
