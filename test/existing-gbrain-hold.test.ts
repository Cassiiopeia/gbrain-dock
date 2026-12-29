// A gbrain the user already runs: gbrain-dock's own jobs stay out of its brain until the user decides.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import type { CommandResult } from "../src/core/contract.ts";
import { customBrainHome } from "../src/onboarding/dock-brain-home.ts";
import { existingGbrainHoldReason } from "../src/onboarding/existing-gbrain-hold.ts";
import { startSupervisor } from "../src/serve/supervisor.ts";
import { freeLoopbackPorts } from "./engine-helpers.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const synced = { ok: true, code: "ok", data: { plans: [], results: [] } } as unknown as CommandResult;

/** Starts the supervisor on a home with a gbrain and counts the AI-tool file syncs it runs. */
async function startAndCountSyncs(ctx: ReturnType<typeof homeWithGbrain>, wait: { isServerAwaited?: boolean; isSyncAwaited?: boolean; isHoldLogAwaited?: boolean } = {}): Promise<{ syncs: number; spawns: number; log: string }> {
  let syncs = 0;
  let spawns = 0;
  let endChild: (code: number) => void = () => {};
  const exited = new Promise<number>((resolve) => (endChild = resolve));
  const sup = await startSupervisor(ctx, {
    freePort: async (start) => start,
    // The real process list would find any gbrain server running on this computer and report it instead of the hold
    processList: async () => [],
    harnessCtx: async (c) => ({ ...c, mcp: { url: "http://127.0.0.1:1/mcp", token: "t" }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: null }) } }),
    server: {
      proc: { isAlive: () => false, commandLine: async () => null, killTree: async () => endChild(0) },
      spawn: () => (spawns++, { pid: 9003, exited }),
      health: async () => ({ ok: false, version: null, answered: false }),
      portInUse: async () => false,
      locate: () => ({ bun: "bun", cli: "cli.ts" }),
      apiKey: async () => null,
      timing: { startTimeoutMs: 100 },
    },
    ui: null,
    stopPollMs: 50,
    scheduleTickMs: 0,
    harnessSync: { apply: async () => { syncs += 1; return synced; }, version: "1.0.0" },
  });
  try {
    // The start-up sync and the server start run in the background; a held start shows nothing, so it only waits a moment unless a log line is awaited
    const logPath = join(ctx.stateDir, "logs", "gbrain-server.log");
    const readLog = () => { try { return readFileSync(logPath, "utf8"); } catch { return ""; } };
    const isAwaitedThingDone = () => (!wait.isServerAwaited || spawns > 0) && (!wait.isSyncAwaited || syncs > 0) && (!wait.isHoldLogAwaited || readLog().includes("gbrain server not started"));
    const isAnythingAwaited = wait.isServerAwaited || wait.isSyncAwaited || wait.isHoldLogAwaited;
    const deadline = Date.now() + (isAnythingAwaited ? 15_000 : 300);
    while (Date.now() < deadline && !(isAnythingAwaited && isAwaitedThingDone())) await new Promise((resolve) => setTimeout(resolve, 25));
    return { syncs, spawns, log: readLog() };
  } finally {
    await sup.stop("test");
  }
}

async function homeWithFreePorts(isUserInstalled: boolean) {
  const [port, uiPort] = await freeLoopbackPorts(2);
  return homeWithGbrain({ isUserInstalled, config: { port, uiPort } });
}

describe("which gbrain gbrain-dock's jobs leave alone", () => {
  test("a gbrain the user installed first, with its brain set up: held, with the reason", () => {
    const reason = existingGbrainHoldReason(homeWithGbrain({ isUserInstalled: true }));
    expect(reason).toContain("did not install");
  });

  // A home may be reached through a link: /tmp on macOS, a junction on Windows (#846)
  test("a brain is Dock's own only in its own brain-home, by the real path and through a link", () => {
    const root = mkdtempSync(join(tmpdir(), "gbrain-dock-link-"));
    const [home, linked, persons] = [join(root, "home"), join(root, "link"), join(root, "persons")];
    const whose = (typed: string, gbrainHome: string) => {
      const ctx = makeCtx({ home: typed });
      ctx.config.paths.gbrainHome = gbrainHome;
      return customBrainHome(ctx);
    };
    const own = join(makeCtx({ home }).stateDir, "brain-home");
    mkdirSync(own, { recursive: true });
    mkdirSync(join(persons, "brain-home"), { recursive: true });
    symlinkSync(home, linked, "junction");
    try {
      const ownThroughLink = join(makeCtx({ home: linked }).stateDir, "brain-home");
      expect([whose(home, own), whose(linked, own), whose(home, ownThroughLink)]).toEqual(["dock", "dock", "dock"]);
      expect([whose(home, persons), whose(linked, persons), whose(linked, join(persons, "brain-home"))]).toEqual(["person", "person", "person"]);
    } finally {
      unlinkSync(linked);
      rmSync(root, { recursive: true, force: true });
    }
  });

});

describe("the supervisor on a PC with the user's own gbrain", () => {

  test("starts no gbrain server of its own before the person switches the AI tool connection on", async () => {
    // Windows scans the process list slower: wait for the hold line instead of a fixed moment
    const startOutcome = await startAndCountSyncs(await homeWithFreePorts(true), { isHoldLogAwaited: true });
    expect(startOutcome.spawns).toBe(0);
    expect(startOutcome.log).toContain("gbrain server not started");
  }, 30_000); // timed out at the 5 s default on Windows CI (the hold line took longer)

});
