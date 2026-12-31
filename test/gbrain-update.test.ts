// gbrain update: version compare, the GitHub check, backups, the queue job order, rollback on a failed step or
// verification, manual rollback, backup retention and the automatic check. Everything runs in a temp home with a
// fake bun global folder, fake bun/gbrain processes and a fake GitHub.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBackup, listBackups, locateGbrainPackage, readInstalledGbrain, readUpdateState, restoreBackup } from "../src/core/gbrain-update.ts";
import { OLD, NEW, homeWithGbrain, writePackage, harness } from "./gbrain-update-fixtures.ts";
import { fakeGbrain } from "./engine-helpers.ts";
import { assertRoomToRepair, copyBeforeRepair, revertRepair, writeRepairJournal } from "../src/backup/restore-repair.ts";
import { readPendingRestore, refuseWhileRepairOpen, repairJournalPath, setAsideRepairJournal, writePendingRestore } from "../src/core/pending-restore.ts";
import { unfinishedMoveBackHold } from "../src/database/move-back-journal.ts";
import { serverLayout } from "../src/database/private-server-layout.ts";

describe("backups", () => {
  test("a backup moves the global folder, copies the brain without lock folders, and restores both", async () => {
    const ctx = homeWithGbrain();
    const location = locateGbrainPackage(ctx)!;
    expect(location.globalDir).toBe(join(ctx.home, ".bun", "install", "global"));
    const backup = await createBackup(ctx, location, "update");
    expect(existsSync(location.globalDir)).toBe(false);
    expect(existsSync(join(backup.dir, "package", "node_modules", "gbrain", "src", "cli.ts"))).toBe(true);
    expect(readFileSync(join(backup.dir, "brain", "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(existsSync(join(backup.dir, "brain", ".locks"))).toBe(false);
    expect(existsSync(join(backup.dir, "brain", "brain.pglite", ".gbrain-persistence.sock"))).toBe(false);
    expect(backup.manifest.build.version).toBe(OLD.version);

    writePackage(location.bunInstall, NEW.version, NEW.sha.slice(0, 7));
    writeFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "v2");
    // The brain comes back as a copy, so its relocated source checkouts are re-stamped (gbrain's self-transfer).
    const calls: string[][] = [];
    const gbrain = {
      locate: () => ({ bun: "bun", cli: "cli.ts" }),
      run: async (args: string[]) => {
        calls.push(args);
        const json = args[1] === "list" ? { sources: [{ id: "default" }] } : args.includes("--dry-run") ? { relocated: false } : null;
        return { exitCode: 0, stdout: "", stderr: "", json, timedOut: false };
      },
    };
    expect(await restoreBackup(ctx, backup, { gbrain })).toBe("all sources in place");
    expect(calls.map((c) => c.slice(0, 4).join(" "))).toEqual(["list --limit 1", "sources list --json", "sources writer transfer prepare"]);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    // The backup is only copied from; the job removes it when done
    expect(existsSync(backup.dir)).toBe(true);
  });

});

describe("the update job", () => {
  test("runs backup, install, migrations, start and verification in order inside one queue job", async () => {
    const ctx = homeWithGbrain();
    const { updater, events, queue } = harness(ctx);
    const { started, done } = await updater.apply({ trigger: "manual" });
    expect(started.inProgress?.action).toBe("update");
    const result = await done;
    expect(result.state).toBe("updated");
    expect(result.from?.version).toBe(OLD.version);
    expect(result.to).toEqual({ version: NEW.version, commit: NEW.sha });
    expect(events).toEqual([
      // The check runs while the server is still up
      `check add -g --backend=copyfile github:garrytan/gbrain#${NEW.sha}`,
      "server.stop",
      `exec add -g --backend=copyfile github:garrytan/gbrain#${NEW.sha}`,
      "gbrain apply-migrations --yes --non-interactive --no-autopilot-install",
      "server.start",
      "server.healthy",
      "verify",
      "harness",
      "server.start",
      "server.healthy",
    ]);
    expect(result.steps).toContain("AI tool connections re-applied (1 step(s))");
    expect(queue.snapshot().recent[0]).toMatchObject({ kind: "gbrain_upgrade", state: "done" });
    const state = updater.status();
    expect(state.current).toEqual({ version: NEW.version, commit: NEW.sha, ref: "stable" });
    expect(state.updateAvailable).toBe(false);
    expect(state.lastResult?.state).toBe("updated");
    expect(state.rollbackTo?.version).toBe(OLD.version);
    expect(state.inProgress).toBeNull();
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v2-migrated");
  });

  test("a failed verification stops the server and restores the old code and brain", async () => {
    const ctx = homeWithGbrain();
    const { updater, events } = harness(ctx, {
      verify: async () => {
        events.push("verify");
        throw new Error("MCP search failed: boom");
      },
    });
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(result.error).toContain("MCP search failed");
    // The restored version's own setup runs again after the restore.
    expect(events.slice(-5)).toEqual(["verify", "server.stop", "harness", "server.start", "server.healthy"]);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(listBackups(ctx)).toEqual([]);
    const state = readUpdateState(ctx);
    expect(state.lastResult).toMatchObject({ action: "update", state: "rolled_back", to: { version: NEW.version } });
  });

});

// A restore over a damaged database whose upgrade failed: the installed gbrain cannot migrate it
function owedUpgrade(isNewBroken: boolean) {
  const ctx = homeWithGbrain();
  const brain = join(ctx.home, ".gbrain");
  const data = serverLayout(ctx).data;
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "pages"), "restored");
  const backup = { name: "gbrain-test", gbrainVersion: "0.1.0.0", outsideFolders: [], marks: [], storagePath: null } as never;
  writePendingRestore(brain, { backup, setAside: `${brain}.aside`, isConfigDamaged: false, isGivingUpUpdateRecovery: false, failure: "old", isUpgradeFailed: true });
  const installed = () => readInstalledGbrain(ctx)?.version ?? "";
  const gbrain = fakeGbrain((args) => {
    if (args[0] === "--version") return { stdout: installed() };
    if (args[0] !== "apply-migrations") return { json: { sources: [] } };
    writeFileSync(join(data, "pages"), "half-upgraded");
    return { exitCode: installed() === NEW.version && !isNewBroken ? 0 : 1 };
  });
  return { ctx, brain, data, run: harness(ctx, { gbrain: () => gbrain }) };
}

describe("a gbrain update over a restore whose upgrade failed", () => {
  test("installs the newer gbrain, the restore's steps finish and the hold clears", async () => {
    const { ctx, data, run } = owedUpgrade(false);
    const result = await (await run.updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("updated");
    expect(readInstalledGbrain(ctx)?.version).toBe(NEW.version);
    expect(unfinishedMoveBackHold(ctx)).toBeNull();
    expect(existsSync(`${data}.before-update`)).toBe(false);
  });

  test("a newer gbrain that fails too is taken back with the database and the brain, and said", async () => {
    const { ctx, brain, data, run } = owedUpgrade(true);
    const result = await (await run.updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(data, "pages"), "utf8")).toBe("restored");
    expect(readPendingRestore(ctx)).toMatchObject({ isUpgradeFailed: true, failure: result.error });
    expect(unfinishedMoveBackHold(ctx)).not.toBeNull();
    expect(existsSync(join(brain, "config.json"))).toBe(true);
    // Going back to an older gbrain stays refused; the automatic check does not try by itself
    await expect(run.updater.rollback()).rejects.toThrow(result.error!);
    await expect(run.updater.apply({ trigger: "auto", force: true })).rejects.toThrow(result.error!);
  });

  test("a try cut off after the install is put back at the next start", async () => {
    const { ctx, data } = owedUpgrade(false);
    const location = locateGbrainPackage(ctx)!;
    await copyBeforeRepair(ctx);
    await createBackup(ctx, location, "update", (made) => writeRepairJournal(ctx, { packageBackup: made.dir, globalDir: location.globalDir }));
    writePackage(location.bunInstall, NEW.version, NEW.sha.slice(0, 7));
    writeFileSync(join(data, "pages"), "half-upgraded");
    expect(unfinishedMoveBackHold(ctx)).not.toBeNull();
    expect(await revertRepair(ctx)).toBe(true);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(data, "pages"), "utf8")).toBe("restored");
    expect(readPendingRestore(ctx)).toMatchObject({ failure: "old" });
    expect(await revertRepair(ctx)).toBe(false);
  });

  test("too little room: nothing is started", () => {
    const { ctx } = owedUpgrade(false);
    expect(() => assertRoomToRepair(ctx, locateGbrainPackage(ctx)!, () => 1_000_000)).toThrow("MB");
  });

  test("a journal that cannot be read holds, refuses a move and is set aside after a restore", () => {
    const { ctx } = owedUpgrade(false);
    writeFileSync(repairJournalPath(ctx), "{ cut");
    expect(unfinishedMoveBackHold(ctx)?.message).toContain("restore-repair.json");
    expect(() => refuseWhileRepairOpen(ctx)).toThrow();
    setAsideRepairJournal(ctx);
    expect(() => refuseWhileRepairOpen(ctx)).not.toThrow();
  });
});
