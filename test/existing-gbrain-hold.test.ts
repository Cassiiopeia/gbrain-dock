// A gbrain the user already runs: gbrain-dock's own jobs stay out of its brain until the user decides.

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CommandResult } from "../src/core/contract.ts";
import { markGbrainManagedAtUserRequest } from "../src/core/gbrain-install-record.ts";
import { saveExistingGbrainChoice } from "../src/onboarding/existing-gbrain-choice.ts";
import { existingGbrainHoldReason, existingGbrainServerHold } from "../src/onboarding/existing-gbrain-hold.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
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

  test("a gbrain gbrain-dock installed, or one the user asked it to manage: not held", () => {
    expect(existingGbrainHoldReason(homeWithGbrain({ isUserInstalled: false }))).toBeNull();
    const requested = homeWithGbrain({ isUserInstalled: true });
    markGbrainManagedAtUserRequest(requested);
    expect(existingGbrainHoldReason(requested)).toBeNull();
  });

  test("no gbrain on the PC, or a gbrain whose brain is not set up yet: nothing to leave alone", () => {
    const noBrain = homeWithGbrain({ isUserInstalled: true });
    rmSync(join(noBrain.home, ".gbrain"), { recursive: true });
    expect(existingGbrainHoldReason(noBrain)).toBeNull();
    const noGbrain = homeWithGbrain({ isUserInstalled: true });
    rmSync(join(noGbrain.home, ".bun"), { recursive: true });
    expect(existingGbrainHoldReason(noGbrain)).toBeNull();
  });
});

describe("when gbrain-dock's own gbrain server may start beside the user's gbrain", () => {
  test("held until the toolServer switch is on, and only for the user's own gbrain", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    expect(existingGbrainServerHold(ctx)).toContain("server stays off");
    saveExistingGbrainChoice(ctx, "later");
    expect(existingGbrainServerHold(ctx)).not.toBeNull();
    saveExistingGbrainChoice(ctx, "use-as-is", ["scheduler"]);
    expect(existingGbrainServerHold(ctx)).not.toBeNull();
    saveExistingGbrainChoice(ctx, "use-as-is", ["toolServer"]);
    expect(existingGbrainServerHold(ctx)).toBeNull();
    expect(existingGbrainServerHold(homeWithGbrain({ isUserInstalled: false }))).toBeNull();
  });
});

describe("the supervisor on a PC with the user's own gbrain", () => {
  test("starts no job (the AI-tool file sync here) and writes one line saying why", async () => {
    const startOutcome = await startAndCountSyncs(await homeWithFreePorts(true));
    expect(startOutcome.syncs).toBe(0);
    expect(startOutcome.log).toContain("[existing-gbrain] jobs held");
  });

  test("runs its jobs as before on a gbrain it installed", async () => {
    const startOutcome = await startAndCountSyncs(await homeWithFreePorts(false), { isServerAwaited: true, isSyncAwaited: true });
    expect(startOutcome.syncs).toBeGreaterThan(0);
    expect(startOutcome.log).not.toContain("jobs held");
    expect(startOutcome.spawns).toBeGreaterThan(0);
  });

  test("starts no gbrain server of its own before the person switches the AI tool connection on", async () => {
    // Windows scans the process list slower: wait for the hold line instead of a fixed moment
    const startOutcome = await startAndCountSyncs(await homeWithFreePorts(true), { isHoldLogAwaited: true });
    expect(startOutcome.spawns).toBe(0);
    expect(startOutcome.log).toContain("gbrain server not started");
  });

  test("an AI tool gbrain-dock already wired to its server keeps that server running", async () => {
    const ctx = await homeWithFreePorts(true);
    writeJsonAtomic(join(ctx.stateDir, "receipts", "claude-code", "a.json"), { schema: 1, harness: "claude-code", target: "default", root: ctx.home, dockVersion: "1", writtenAt: "", backupDir: null, items: [{ kind: "json", item: "mcp_entry", path: join(ctx.home, ".claude.json"), pointer: ["mcpServers", "gbrain"], sha256: "x" }] });
    expect((await startAndCountSyncs(ctx, { isServerAwaited: true })).spawns).toBeGreaterThan(0);
  });
});
