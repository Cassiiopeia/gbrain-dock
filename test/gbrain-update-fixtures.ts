// Shared fixtures of the gbrain update tests: a temp home with a fake bun global folder, fake bun/gbrain processes and a fake GitHub.

import { expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import type { ExecFn } from "../src/core/gbrain-update.ts";
import { GbrainUpdater, type GbrainUpdaterDeps } from "../src/serve/gbrain-updater.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { fakeFetch, fakeGbrain, jsonResponse } from "./engine-helpers.ts";

export const OLD = { version: "0.60.743.0", sha: "1fd8812aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
export const NEW = { version: "0.60.794.0", sha: "54bee78af91a07f14aee87af707d9a72a7592f32" };

/** The parts a restore expects of a real database folder. */
export function writeDatabaseFiles(database: string): void {
  mkdirSync(join(database, "global"), { recursive: true });
  mkdirSync(join(database, "base", "1"), { recursive: true });
  writeFileSync(join(database, "PG_VERSION"), "17");
  writeFileSync(join(database, "global", "pg_control"), "made-up");
}

/** isUserInstalled: a gbrain the user installed before gbrain-dock (no install marker, no update record). */
export function homeWithGbrain(opts: { config?: Record<string, unknown>; isUserInstalled?: boolean } = {}): Ctx {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-gbu-"));
  writePackage(join(home, ".bun"), OLD.version, OLD.sha.slice(0, 7));
  const brain = join(home, ".gbrain");
  mkdirSync(join(brain, "brain.pglite"), { recursive: true });
  mkdirSync(join(brain, ".locks"), { recursive: true });
  writeFileSync(join(brain, "config.json"), JSON.stringify({ engine: "pglite" }));
  writeDatabaseFiles(join(brain, "brain.pglite"));
  writeFileSync(join(brain, "brain.pglite", "data"), "v1");
  writeFileSync(join(brain, ".locks", "held"), "x");
  writeFileSync(join(brain, "brain.pglite", ".gbrain-persistence.sock"), "");
  mkdirSync(join(home, ".gbrain-dock"), { recursive: true });
  if (opts.config) writeFileSync(join(home, ".gbrain-dock", "config.json"), JSON.stringify(opts.config));
  if (!opts.isUserInstalled) writeFileSync(join(home, ".gbrain-dock", "gbrain-installed-by-dock.json"), JSON.stringify({ installedAt: "2026-12-01T00:00:00.000Z", source: "dock-install" }));
  return makeCtx({ home, env: { ...process.env, BUN_INSTALL: join(home, ".bun") } });
}

export function writePackage(bunInstall: string, version: string, shortSha: string, extraDeps: Record<string, string> = {}): void {
  const global = join(bunInstall, "install", "global");
  const pkg = join(global, "node_modules", "gbrain");
  mkdirSync(join(pkg, "src"), { recursive: true });
  writeFileSync(join(pkg, "src", "cli.ts"), `// gbrain ${version}`);
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "gbrain", version }));
  writeFileSync(join(global, "package.json"), JSON.stringify({ dependencies: { gbrain: "github:garrytan/gbrain#stable", ...extraDeps } }));
  writeFileSync(join(global, "bun.lock"), `{ "packages": { "gbrain": ["gbrain@github:garrytan/gbrain#${shortSha}", {}] } }`);
}

export function github(build: { version: string; sha: string } = NEW, opts: { apiStatus?: number } = {}) {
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
export function harness(ctx: Ctx, overrides: Partial<GbrainUpdaterDeps> = {}, build = NEW, opts: { serverStepDelayMilliseconds?: number } = {}) {
  const events: string[] = [];
  // A real server takes time to stop and start: a delay makes the measured downtime visible
  const pause = () => Bun.sleep(opts.serverStepDelayMilliseconds ?? 0);
  const server = {
    stop: async () => void (await pause(), events.push("server.stop")),
    start: async () => void (await pause(), events.push("server.start")),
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
