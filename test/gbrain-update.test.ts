// gbrain update: version compare, the GitHub check, backups, the queue job order, rollback on a failed step or
// verification, manual rollback, backup retention and the automatic check. Everything runs in a temp home with a
// fake bun global folder, fake bun/gbrain processes and a fake GitHub.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBackup, listBackups, locateGbrainPackage, readInstalledGbrain, readUpdateState, restoreBackup } from "../src/core/gbrain-update.ts";
import { OLD, NEW, homeWithGbrain, writePackage, harness } from "./gbrain-update-fixtures.ts";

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
