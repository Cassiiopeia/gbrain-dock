// gbrain update: version compare, the GitHub check, backups, the queue job order, rollback on a failed step or
// verification, manual rollback, backup retention and the automatic check. Everything runs in a temp home with a
// fake bun global folder, fake bun/gbrain processes and a fake GitHub.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { ENGINE_API_PREFIX, ENGINE_ROUTES, ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import {
  checkGbrainUpdate,
  compareGbrainVersions,
  createBackup,
  fetchLatestGbrain,
  isUpdateWanted,
  listBackups,
  locateGbrainPackage,
  pruneBackups,
  readInstalledGbrain,
  recoverInterruptedUpdate,
  writeInProgressMarker,
  writeUpdateState,
  readUpdateState,
  repoOf,
  restoreBackup,
  withAvailability,
  type ExecFn,
} from "../src/core/gbrain-update.ts";
import { GbrainUpdater, verifyGbrain, type GbrainUpdaterDeps } from "../src/serve/gbrain-updater.ts";
import { reapplyHarness } from "../src/serve/gbrain-verify.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { fakeFetch, fakeGbrain, jsonResponse } from "./engine-helpers.ts";

const OLD = { version: "0.60.743.0", sha: "1fd8812aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
const NEW = { version: "0.60.794.0", sha: "54bee78af91a07f14aee87af707d9a72a7592f32" };

/** isUserInstalled: a gbrain the user installed before gbrain-dock (no install marker, no update record). */
function homeWithGbrain(opts: { config?: Record<string, unknown>; isUserInstalled?: boolean } = {}): Ctx {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-gbu-"));
  writePackage(join(home, ".bun"), OLD.version, OLD.sha.slice(0, 7));
  const brain = join(home, ".gbrain");
  mkdirSync(join(brain, "brain.pglite"), { recursive: true });
  mkdirSync(join(brain, ".locks"), { recursive: true });
  writeFileSync(join(brain, "config.json"), JSON.stringify({ engine: "pglite" }));
  writeFileSync(join(brain, "brain.pglite", "data"), "v1");
  writeFileSync(join(brain, ".locks", "held"), "x");
  writeFileSync(join(brain, "brain.pglite", ".gbrain-persistence.sock"), "");
  mkdirSync(join(home, ".gbrain-dock"), { recursive: true });
  if (opts.config) writeFileSync(join(home, ".gbrain-dock", "config.json"), JSON.stringify(opts.config));
  if (!opts.isUserInstalled) writeFileSync(join(home, ".gbrain-dock", "gbrain-installed-by-dock.json"), JSON.stringify({ installedAt: "2026-12-01T00:00:00.000Z" }));
  return makeCtx({ home, env: { ...process.env, BUN_INSTALL: join(home, ".bun") } });
}

function writePackage(bunInstall: string, version: string, shortSha: string, extraDeps: Record<string, string> = {}): void {
  const global = join(bunInstall, "install", "global");
  const pkg = join(global, "node_modules", "gbrain");
  mkdirSync(join(pkg, "src"), { recursive: true });
  writeFileSync(join(pkg, "src", "cli.ts"), `// gbrain ${version}`);
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "gbrain", version }));
  writeFileSync(join(global, "package.json"), JSON.stringify({ dependencies: { gbrain: "github:garrytan/gbrain#stable", ...extraDeps } }));
  writeFileSync(join(global, "bun.lock"), `{ "packages": { "gbrain": ["gbrain@github:garrytan/gbrain#${shortSha}", {}] } }`);
}

function github(build: { version: string; sha: string } = NEW, opts: { apiStatus?: number } = {}) {
  const seen: string[] = [];
  const fetch = fakeFetch({
    "https://api.github.com/": (url) => {
      seen.push(url);
      return opts.apiStatus ? new Response("rate limited", { status: opts.apiStatus }) : jsonResponse({ sha: build.sha });
    },
    "https://raw.githubusercontent.com/": (url) => {
      seen.push(url);
      return jsonResponse({ name: "gbrain", version: build.version });
    },
  });
  return { fetch, seen };
}

/** Records server stop/start and every step of the job in one ordered list. */
function harness(ctx: Ctx, overrides: Partial<GbrainUpdaterDeps> = {}, build = NEW) {
  const events: string[] = [];
  const server = {
    stop: async () => void events.push("server.stop"),
    start: async () => void events.push("server.start"),
    waitHealthy: async () => void events.push("server.healthy"),
  };
  const queue = new MaintenanceQueue(server);
  // What the check before the update (bun add --dry-run) answers; a test changes it to make the check fail
  const check = { answer: { exitCode: 0, stdout: "", stderr: "" } };
  const exec: ExecFn = async (argv, opts) => {
    if (argv.includes("--dry-run")) {
      events.push(`check ${argv.slice(1).filter((arg) => arg !== "--dry-run").join(" ")}`);
      return check.answer;
    }
    events.push(`exec ${argv.slice(1).join(" ")}`);
    expect(existsSync(join(opts.env.BUN_INSTALL, "install", "global", "node_modules", "gbrain"))).toBe(false);
    writePackage(opts.env.BUN_INSTALL, build.version, build.sha.slice(0, 7));
    return { exitCode: 0, stdout: "installed", stderr: "" };
  };
  const gbrain = fakeGbrain((args) => {
    // Reads (the restore's read check and source re-stamp) change nothing
    if (args[0] === "list" || args[0] === "sources") return { exitCode: 0, stdout: "" };
    events.push(`gbrain ${args.join(" ")}`);
    // A migration that changes the brain: a rollback must undo it.
    writeFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "v2-migrated");
    return { exitCode: 0, stdout: "ok" };
  });
  const { fetch } = github(build);
  const updater = new GbrainUpdater(ctx, {
    queue,
    server,
    fetch,
    exec,
    gbrain: () => gbrain,
    harnessSnapshot: async () => "claude/default=gbrain-dock",
    reapplyHarness: async () => {
      events.push("harness");
      return "AI tool connections re-applied (1 step(s))";
    },
    verify: async () => {
      events.push("verify");
      return ["health ok"];
    },
    mcpToken: async () => "tok",
    bun: () => "bun.exe",
    tickMs: 0,
    ...overrides,
  });
  return { updater, events, queue, check };
}

describe("versions and the GitHub check", () => {
  test("compareGbrainVersions orders four-part versions numerically", () => {
    expect(compareGbrainVersions("0.60.794.0", "0.60.743.0")).toBe(1);
    expect(compareGbrainVersions("0.60.99.0", "0.60.100.0")).toBe(-1);
    expect(compareGbrainVersions("v0.60.743.0", "0.60.743")).toBe(0);
    expect(() => compareGbrainVersions("stable", "0.1.0")).toThrow();
  });

  test("stable takes only a newer version; a pinned ref takes any other build", () => {
    const old = { version: OLD.version, commit: OLD.sha.slice(0, 7) };
    expect(isUpdateWanted("stable", old, { ref: "stable", version: NEW.version, commit: NEW.sha })).toBe(true);
    expect(isUpdateWanted("stable", { version: NEW.version, commit: NEW.sha }, { ref: "stable", version: OLD.version, commit: OLD.sha })).toBe(false);
    expect(isUpdateWanted("stable", old, { ref: "stable", version: OLD.version, commit: OLD.sha })).toBe(false);
    expect(isUpdateWanted("v0.60.700.0", { version: NEW.version, commit: NEW.sha }, { ref: "v0.60.700.0", version: "0.60.700.0", commit: "abc1234" })).toBe(true);
    expect(isUpdateWanted("v0.60.743.0", old, { ref: "v0.60.743.0", version: OLD.version, commit: OLD.sha })).toBe(false);
    expect(isUpdateWanted("stable", null, { ref: "stable", version: NEW.version, commit: NEW.sha })).toBe(false);
    expect(repoOf("github:garrytan/gbrain#stable")).toBe("garrytan/gbrain");
    expect(repoOf("gbrain@1.0")).toBe("garrytan/gbrain");
  });

  test("fetchLatestGbrain reads the ref's commit, then package.json at that commit", async () => {
    const { fetch, seen } = github();
    expect(await fetchLatestGbrain("garrytan/gbrain", "stable", { fetch })).toEqual({ ref: "stable", commit: NEW.sha, version: NEW.version });
    expect(seen).toEqual([`https://api.github.com/repos/garrytan/gbrain/commits/stable`, `https://raw.githubusercontent.com/garrytan/gbrain/${NEW.sha}/package.json`]);
  });

  test("a rate-limited API still yields the version from the raw package.json at the ref", async () => {
    const { fetch, seen } = github(NEW, { apiStatus: 403 });
    expect(await fetchLatestGbrain("garrytan/gbrain", "stable", { fetch })).toEqual({ ref: "stable", commit: null, version: NEW.version });
    expect(seen[1]).toBe("https://raw.githubusercontent.com/garrytan/gbrain/stable/package.json");
    await expect(fetchLatestGbrain("garrytan/gbrain", "stable", { fetch: fakeFetch({}) })).rejects.toThrow(/cannot read/);
  });

  test("checkGbrainUpdate records the answer; offline keeps it and records the error", async () => {
    const ctx = homeWithGbrain();
    const state = await checkGbrainUpdate(ctx, { fetch: github().fetch });
    expect(state.current).toEqual({ version: OLD.version, commit: OLD.sha.slice(0, 7), ref: null });
    expect(state.latest?.version).toBe(NEW.version);
    expect(state.updateAvailable).toBe(true);
    const offline = await checkGbrainUpdate(ctx, { fetch: fakeFetch({}) });
    expect(offline.latest?.version).toBe(NEW.version);
    expect(offline.lastCheckError).toMatch(/cannot read/);
  });
});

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

  test("pruneBackups keeps the newest two", async () => {
    let tick = 0;
    const base = homeWithGbrain();
    const ctx: Ctx = { ...base, now: () => new Date(Date.UTC(2026, 11, 4, 10, 0, tick++)) };
    for (let i = 0; i < 4; i++) {
      await createBackup(ctx, locateGbrainPackage(ctx)!, "update");
      writePackage(join(ctx.home, ".bun"), OLD.version, OLD.sha.slice(0, 7));
    }
    const before = listBackups(ctx).map((b) => b.dir);
    expect(before.length).toBe(4);
    expect(pruneBackups(ctx)).toEqual(before.slice(2));
    expect(listBackups(ctx).map((b) => b.dir)).toEqual(before.slice(0, 2));
  });
});

describe("an update cut off by a crash", () => {
  test("the next start restores the backup the marker names", async () => {
    const ctx = homeWithGbrain();
    const backup = await createBackup(ctx, locateGbrainPackage(ctx)!, "update");
    writeInProgressMarker(ctx, backup, "update");
    writeFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "half-migrated");
    expect(readInstalledGbrain(ctx)).toBeNull();
    const marker = join(ctx.stateDir, "run", "gbrain-update.inprogress.json");
    writeFileSync(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, "utf8")), pid: 999999 }));
    // The job's process is still alive: not touched.
    expect(await recoverInterruptedUpdate(ctx, () => true)).toBeNull();
    const note = await recoverInterruptedUpdate(ctx, () => false);
    expect(note).toContain("after an interrupted update");
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(existsSync(marker)).toBe(false);
    expect(readUpdateState(ctx).lastResult?.state).toBe("rolled_back");
    expect(await recoverInterruptedUpdate(ctx, () => false)).toBeNull();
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

  test("AI tool connections that cannot be re-applied roll the update back", async () => {
    const ctx = homeWithGbrain();
    let calls = 0;
    const { updater, events } = harness(ctx, {
      reapplyHarness: async () => {
        calls++;
        events.push("harness");
        if (calls === 1) throw new Error("AI tool connections not re-applied: gbrain setup claude-code exited 1");
        return "AI tool connections re-applied (1 step(s))";
      },
    });
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(result.error).toContain("not re-applied");
    expect(events.slice(-6)).toEqual(["verify", "harness", "server.stop", "harness", "server.start", "server.healthy"]);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(result.steps.filter((s) => s.startsWith("AI tool connections"))).toEqual(["AI tool connections re-applied (1 step(s))"]);
  });

  test("a failed install rolls back without running migrations", async () => {
    const ctx = homeWithGbrain();
    // The check passes; the install itself fails after the server was stopped
    const failInstall: ExecFn = async (argv) => ({ exitCode: argv.includes("--dry-run") ? 0 : 1, stdout: "", stderr: "error: DependencyLoop" });
    const { updater, events } = harness(ctx, { exec: failInstall });
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(result.error).toContain("DependencyLoop");
    expect(events.some((e) => e.startsWith("gbrain "))).toBe(false);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
  });

  test("up to date: no job, a refusal with up_to_date", async () => {
    const ctx = homeWithGbrain();
    const { updater, events } = harness(ctx, {}, OLD);
    await expect(updater.apply({ trigger: "manual" })).rejects.toMatchObject({ code: "up_to_date" });
    expect(events).toEqual([]);
  });

  test("manual rollback returns to the previous version and keeps the newer one as a backup", async () => {
    const ctx = homeWithGbrain();
    const { updater } = harness(ctx);
    expect((await (await updater.apply({ trigger: "manual" })).done).state).toBe("updated");
    const back = await (await updater.rollback()).done;
    expect(back.state).toBe("rollback_done");
    expect(back.to?.version).toBe(OLD.version);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    const state = updater.status();
    expect(state.rollbackTo?.version).toBe(NEW.version);
    expect(state.updateAvailable).toBe(true);
    expect(state.autoHold).toMatch(/rolled back from/);
    expect(listBackups(ctx).length).toBe(1);
  });

  test("a second apply while one runs is refused", async () => {
    const ctx = homeWithGbrain();
    const { updater } = harness(ctx);
    const first = await updater.apply({ trigger: "manual" });
    await expect(updater.apply({ trigger: "manual" })).rejects.toMatchObject({ code: "already_running" });
    await first.done;
  });

  test("no MCP token: refused before anything happens", async () => {
    const ctx = homeWithGbrain();
    const { updater, events } = harness(ctx, { mcpToken: async () => null });
    await expect(updater.apply({ trigger: "manual" })).rejects.toMatchObject({ code: "mcp_token_missing" });
    expect(events).toEqual([]);
  });
});

describe("a brain left out of place by a failed restore (0.16.2)", () => {
  /** What 0.16.2 left behind: the package moved back out of the backup, the brain aside, two status files in place. */
  async function stuck() {
    const ctx = homeWithGbrain();
    const location = locateGbrainPackage(ctx)!;
    const backup = await createBackup(ctx, location, "update");
    renameSync(join(backup.dir, "package"), location.globalDir);
    const brain = join(ctx.home, ".gbrain");
    const aside = `${brain}.gbrain-dock-replaced-20261217-131639`;
    renameSync(brain, aside);
    mkdirSync(brain);
    writeFileSync(join(brain, "serve-http-status-4701.json"), "{}");
    writeFileSync(join(brain, "update-check.stable.json"), "{}");
    writeUpdateState(ctx, { lastResult: { action: "update", state: "failed", from: null, to: null, at: ctx.now().toISOString(), error: "restore failed", steps: ["restore failed: EPERM"] } });
    return { ctx, backup, aside, brain };
  }

  test("the state asks for a restore and offers the backup", async () => {
    const { ctx } = await stuck();
    const state = readUpdateState(ctx);
    expect(state.isRestoreNeeded).toBe(true);
    expect(state.rollbackTo?.version).toBe(OLD.version);
  });

  test("rollback puts the brain back and leaves the old set-aside folder alone", async () => {
    const { ctx, aside, brain } = await stuck();
    const { updater } = harness(ctx);
    const result = await (await updater.rollback()).done;
    expect(result.state).toBe("rollback_done");
    expect(readFileSync(join(brain, "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(existsSync(aside)).toBe(true);
    expect(readUpdateState(ctx).isRestoreNeeded).toBe(false);
  });

  test("a rollback that cannot read the backup keeps asking for a restore and keeps the backup", async () => {
    const { ctx, backup } = await stuck();
    const unreadable = fakeGbrain(() => ({ exitCode: 1, stdout: "", stderr: "cannot open" }));
    const { updater } = harness(ctx, { gbrain: () => unreadable });
    const result = await (await updater.rollback()).done;
    expect(result.state).toBe("failed");
    expect(readUpdateState(ctx).isRestoreNeeded).toBe(true);
    expect(existsSync(join(backup.dir, "brain", "brain.pglite", "data"))).toBe(true);
  });

  test("a rollback that fails its checks keeps the restored brain and the backup", async () => {
    const { ctx, backup, brain } = await stuck();
    const { updater } = harness(ctx, { verify: async () => Promise.reject(new Error("search failed")) });
    const result = await (await updater.rollback()).done;
    expect(result.state).toBe("failed");
    expect(readFileSync(join(brain, "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(existsSync(join(backup.dir, "brain", "brain.pglite", "data"))).toBe(true);
  });
});

describe("the automatic check", () => {
  test("off when gbrain.autoUpdate is false", async () => {
    const ctx = homeWithGbrain({ config: { gbrain: { autoUpdate: false } } });
    const { updater, events } = harness(ctx);
    await updater.tick();
    expect(events).toEqual([]);
    expect(readUpdateState(ctx).lastCheckAt).toBeNull();
  });

  test("stable: installs a newer build once the interval is due, then waits for the next interval", async () => {
    const ctx = homeWithGbrain();
    const { updater, events } = harness(ctx);
    await updater.tick();
    expect(readInstalledGbrain(ctx)?.version).toBe(NEW.version);
    const count = events.length;
    await updater.tick();
    expect(events.length).toBe(count);
  });

  test("a gbrain the user installed first is never replaced automatically; Update still works on request", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const { updater, events } = harness(ctx);
    await updater.tick();
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(events.some((event) => event.startsWith("exec "))).toBe(false);
    expect(updater.status().autoHold).toContain("not installed by gbrain-dock");
    const { done } = await updater.apply({ trigger: "manual" });
    expect((await done).state).toBe("updated");
    expect(readInstalledGbrain(ctx)?.version).toBe(NEW.version);
    expect(updater.status().autoHold).toBeNull();
  });

  test("a build that rolled back is not retried automatically", async () => {
    const ctx = homeWithGbrain({ config: { gbrain: { checkIntervalHours: 1 } } });
    let now = Date.UTC(2026, 11, 4, 1, 0, 0);
    const timed: Ctx = { ...ctx, now: () => new Date(now) };
    const { updater, events } = harness(timed, { verify: async () => { throw new Error("bad build"); } });
    await updater.tick();
    expect(readUpdateState(timed).lastResult?.state).toBe("rolled_back");
    const count = events.length;
    now += 2 * 3_600_000;
    await updater.tick();
    expect(events.length).toBe(count);
    expect(readUpdateState(timed).lastCheckAt).toBe(new Date(now).toISOString());
  });

  test("a pinned channel installs that ref once", async () => {
    const pinned = { version: "0.60.700.0", sha: "abcdef0123456789abcdef0123456789abcdef01" };
    const ctx = homeWithGbrain({ config: { gbrain: { channel: "v0.60.700.0" } } });
    const { updater, events } = harness(ctx, {}, pinned);
    await updater.tick();
    expect(events).toContain(`exec add -g --backend=copyfile github:garrytan/gbrain#${pinned.sha}`);
    expect(events[0]).toBe(`check add -g --backend=copyfile github:garrytan/gbrain#${pinned.sha}`);
    expect(readInstalledGbrain(ctx)).toEqual({ version: pinned.version, commit: pinned.sha, ref: "v0.60.700.0" });
    const count = events.length;
    await updater.tick();
    expect(events.length).toBe(count);
  });
});

describe("a version that cannot be installed right now", () => {
  const MISSING = { exitCode: 1, stdout: "", stderr: "error: openai@^4.0.0 failed to resolve\nerror: zod@^4.6.6 failed to resolve\nerror: pgvector@^0.2.0 failed to resolve" };

  test("case 1, a package missing from the registry: the server is not stopped, nothing changes, the reason names the packages", async () => {
    const ctx = homeWithGbrain();
    const { updater, events, check } = harness(ctx);
    check.answer = MISSING;
    const { started, done } = await updater.apply({ trigger: "manual" });
    expect(started.inProgress?.phase).toBe("precheck");
    const result = await done;
    expect(result.state).toBe("aborted");
    expect(result.error).toContain("openai@^4.0.0, zod@^4.6.6, pgvector@^0.2.0");
    expect(result.error).toContain("registry or mirror lacks them");
    expect(result.error).toContain(`gbrain ${OLD.version} stays installed and the server was not stopped`);
    // Only the check ran: no stop, no backup, no install, no start
    expect(events).toEqual([`check add -g --backend=copyfile github:garrytan/gbrain#${NEW.sha}`]);
    expect(readInstalledGbrain(ctx)?.version).toBe(OLD.version);
    expect(listBackups(ctx)).toEqual([]);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("v1");
    expect(updater.status().inProgress).toBeNull();
    expect(updater.status().lastResult?.state).toBe("aborted");
  });

  test("case 2, a blocked or slow network: the check times out and says so", async () => {
    const ctx = homeWithGbrain();
    const { updater, events, check } = harness(ctx);
    check.answer = { exitCode: 124, stdout: "", stderr: "timed out after 300s" };
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("aborted");
    expect(result.error).toContain("network is slow or blocked");
    expect(events.every((event) => event.startsWith("check "))).toBe(true);
  });

  test("a failure that names no package shows the end of bun's output", async () => {
    const ctx = homeWithGbrain();
    const { updater, check } = harness(ctx);
    check.answer = { exitCode: 1, stdout: "", stderr: "error: ConnectionRefused downloading tarball" };
    expect((await (await updater.apply({ trigger: "manual" })).done).error).toContain("ConnectionRefused downloading tarball");
  });

  test("the automatic check tries again a day later, not at every tick and not never", async () => {
    const ctx = homeWithGbrain({ config: { gbrain: { checkIntervalHours: 1 } } });
    let now = Date.UTC(2026, 11, 4, 1, 0, 0);
    const timed: Ctx = { ...ctx, now: () => new Date(now) };
    const { updater, events, check } = harness(timed);
    check.answer = MISSING;
    await updater.tick();
    expect(readUpdateState(timed).lastResult?.state).toBe("aborted");
    expect(events).toHaveLength(1);

    // Two hours later: held, so no second check
    now += 2 * 3_600_000;
    await updater.tick();
    expect(events).toHaveLength(1);
    expect(updater.status().autoHold).toContain("could not start and nothing was changed; trying again after");

    // A day later the registry has the packages: the same build installs
    check.answer = { exitCode: 0, stdout: "", stderr: "" };
    now += 23 * 3_600_000;
    await updater.tick();
    expect(readInstalledGbrain(timed)?.version).toBe(NEW.version);
    expect(readUpdateState(timed).lastResult?.state).toBe("updated");
  });

  test("a newer build is not held back by the failure of an older one", async () => {
    const ctx = homeWithGbrain();
    const { updater, check } = harness(ctx);
    check.answer = MISSING;
    await (await updater.apply({ trigger: "manual" })).done;
    const newer = { ...readUpdateState(ctx), latest: { ref: "stable", version: "0.60.800.0", commit: "b".repeat(40) } };
    expect(withAvailability(newer, new Date()).autoHold).toBeNull();
  });
});

describe("verification and the engine routes", () => {
  const sse = (body: unknown) => new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  const server = (opts: { healthVersion?: string; searchError?: boolean } = {}) =>
    fakeFetch({
      "http://127.0.0.1:3131/health": () => jsonResponse({ status: "ok", version: opts.healthVersion ?? NEW.version }),
      "http://127.0.0.1:3131/mcp": async (_url, init) => {
        const rpc = JSON.parse(String(init?.body)) as { id: number; method: string };
        if (rpc.method === "initialize") return sse({ jsonrpc: "2.0", id: rpc.id, result: { serverInfo: { name: "gbrain" } } });
        if (rpc.method === "tools/list") return sse({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "search" }, { name: "get_page" }] } });
        return sse({ jsonrpc: "2.0", id: rpc.id, result: { isError: !!opts.searchError, content: [{ type: "text", text: opts.searchError ? "embedding failed" : "[]" }] } });
      },
    });

  test("verifyGbrain passes health, MCP, search and an unchanged harness", async () => {
    const ctx = homeWithGbrain();
    const passed = await verifyGbrain({ ctx, expectedVersion: NEW.version, token: "tok", harnessBefore: "a" }, { fetch: server(), harnessSnapshot: async () => "a" });
    expect(passed).toEqual([`health ok (${NEW.version})`, "mcp ok (gbrain, 2 tools)", "search ok", "harness status unchanged"]);
  });

  test("verifyGbrain fails on a wrong version, a failed search or a changed harness", async () => {
    const ctx = homeWithGbrain();
    const input = { ctx, expectedVersion: NEW.version, token: "tok", harnessBefore: "a" };
    await expect(verifyGbrain(input, { fetch: server({ healthVersion: OLD.version }), harnessSnapshot: async () => "a" })).rejects.toThrow(/expected/);
    await expect(verifyGbrain(input, { fetch: server({ searchError: true }), harnessSnapshot: async () => "a" })).rejects.toThrow(/search failed/);
    await expect(verifyGbrain(input, { fetch: server(), harnessSnapshot: async () => "b" })).rejects.toThrow(/harness status changed/);
  });

  test("reapplyHarness re-runs gbrain's setup where gbrain-dock ran it, skips turned-off profiles and hand edits, and fails on a failed step or a changed connection", async () => {
    const ctx = homeWithGbrain();
    const seen: unknown[] = [];
    const answer = (results: { outcome: string; detail?: string }[]) =>
      (async (c: Ctx, args: unknown) => {
        seen.push({ apply: c.apply, args });
        return { ok: true, command: "harness apply", code: "applied", data: { results: [{ results }], optedOut: ["claude-code:.claude-c"] } };
      }) as never;
    const line = await reapplyHarness(ctx, "a", { harnessSnapshot: async () => "a", apply: answer([{ outcome: "ran" }, { outcome: "updated" }, { outcome: "skipped_modified" }, { outcome: "skipped" }]) });
    expect(line).toBe("AI tool connections re-applied (2 step(s); left alone: 1 turned-off profile(s), 1 hand-edited item(s))");
    expect(seen[0]).toEqual({ apply: true, args: { action: "apply", refreshOfficial: true } });
    await expect(reapplyHarness(ctx, "a", { harnessSnapshot: async () => "a", apply: answer([{ outcome: "failed", detail: "gbrain setup codex exited 1" }]) })).rejects.toThrow(/exited 1/);
    await expect(reapplyHarness(ctx, "a", { harnessSnapshot: async () => "b", apply: answer([{ outcome: "ran" }]) })).rejects.toThrow(/changed after re-applying/);
  });

  test("the routes are listed in ENGINE_ROUTES and answer through the updater", async () => {
    for (const path of ["/gbrain/update", "/gbrain/update/check", "/gbrain/update/apply", "/gbrain/update/rollback"]) {
      expect(ENGINE_ROUTES.some((r) => r.path === ENGINE_API_PREFIX + path)).toBe(true);
    }
    const ctx = homeWithGbrain();
    const { updater, queue } = harness(ctx, {}, OLD);
    const handler = createEngineHandler({ ctx, token: "t", queue, server: { snapshot: () => ({ state: "running", pid: 1, port: 3131, version: null, lastError: null }) }, gbrainUpdate: updater });
    const call = async (method: string, path: string) => (await handler(new Request(`http://127.0.0.1${ENGINE_API_PREFIX}${path}`, { method, headers: { [ENGINE_TOKEN_HEADER]: "t" } }))).json() as Promise<{ ok: boolean; code: string; data: { current: { version: string } } }>;
    expect(await call("GET", "/gbrain/update")).toMatchObject({ ok: true, code: "status", data: { current: { version: OLD.version } } });
    expect(await call("POST", "/gbrain/update/apply")).toMatchObject({ ok: true, code: "up_to_date" });
    expect(await call("POST", "/gbrain/update/rollback")).toMatchObject({ ok: false, code: "no_backup" });
  });
});
