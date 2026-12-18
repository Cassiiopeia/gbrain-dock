// Gaps left after #230: a build that was rolled back is tried again after a day, the result says how long the server was
// stopped and where it failed, and a manual Update asks first when an AI tool called gbrain a moment ago.

import { describe, expect, test } from "bun:test";
import type { Ctx } from "../src/core/context.ts";
import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import { readInstalledGbrain, readUpdateState, withAvailability } from "../src/core/gbrain-update.ts";
import { noteOwnToolCall, resetOwnToolCalls } from "../src/core/own-tool-calls.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { ServerActivity } from "../src/serve/server-activity.ts";
import { QUIET_MS } from "../src/serve/quiet.ts";
import { harness, homeWithGbrain, NEW, OLD } from "./gbrain-update-fixtures.ts";

const HOUR_MS = 3_600_000;

describe("a build that was rolled back", () => {
  test("is held for a day, then tried again by the automatic check", async () => {
    const ctx = homeWithGbrain({ config: { gbrain: { checkIntervalHours: 1 } } });
    let now = Date.UTC(2026, 11, 4, 1, 0, 0);
    const timed: Ctx = { ...ctx, now: () => new Date(now) };
    let isBuildGood = false;
    const { updater, events } = harness(timed, {
      verify: async () => {
        if (!isBuildGood) throw new Error("bad build");
        return ["health ok"];
      },
    });
    await updater.tick();
    expect(readUpdateState(timed).lastResult?.state).toBe("rolled_back");

    // Two hours later: held, nothing is installed again
    now += 2 * HOUR_MS;
    const count = events.length;
    await updater.tick();
    expect(events.length).toBe(count);
    expect(updater.status().autoHold).toContain("failed and the previous version was put back; trying again after");

    // A day after the failure the same build is tried again, and now it works
    isBuildGood = true;
    now += 23 * HOUR_MS;
    await updater.tick();
    expect(readInstalledGbrain(timed)?.version).toBe(NEW.version);
    expect(readUpdateState(timed).lastResult?.state).toBe("updated");
  });

  test("a restore that failed too stays paused, whatever the time", () => {
    const state = withAvailability(
      {
        ...readUpdateState(homeWithGbrain()),
        latest: { ref: "stable", version: NEW.version, commit: NEW.sha },
        lastResult: { action: "update", state: "failed", from: null, to: { version: NEW.version, commit: NEW.sha }, at: "2026-12-01T00:00:00.000Z", error: "x", steps: ["restore failed: disk"] },
      },
      new Date("2026-12-20T00:00:00.000Z"),
    );
    expect(state.autoHold).toContain("could not be undone");
  });

  test("says where it failed and how long the server was stopped", async () => {
    const ctx = homeWithGbrain();
    const { updater } = harness(ctx, { verify: async () => { throw new Error("MCP search failed: boom"); } }, NEW, { serverStepDelayMilliseconds: 40 });
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(result.failedPhase).toBe("verify");
    // The queue stops the server (40 ms), the restore stops it again, the start takes 40 ms
    expect(result.serverDownMs).toBeGreaterThanOrEqual(80);
    expect(readUpdateState(ctx).lastResult).toMatchObject({ state: "rolled_back", failedPhase: "verify" });
    expect(readUpdateState(ctx).lastResult?.serverDownMs).toBe(result.serverDownMs);
  });

  test("a failure while installing names the install step", async () => {
    const ctx = homeWithGbrain();
    const { updater } = harness(ctx, { exec: async (argv) => (argv.includes("--dry-run") ? { exitCode: 0, stdout: "", stderr: "" } : { exitCode: 1, stdout: "", stderr: "error: tarball is truncated" }) });
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("rolled_back");
    expect(result.failedPhase).toBe("install");
    expect(result.error).toContain("tarball is truncated");
  });

  test("an update that never started has no downtime: the server was not stopped", async () => {
    const ctx = homeWithGbrain();
    const { updater, check } = harness(ctx);
    check.answer = { exitCode: 1, stdout: "", stderr: "error: zod@^4.6.6 failed to resolve" };
    const result = await (await updater.apply({ trigger: "manual" })).done;
    expect(result.state).toBe("aborted");
    expect(result.serverDownMs).toBeUndefined();
    expect(result.failedPhase).toBeUndefined();
  });
});

describe("a manual Update while an AI tool uses gbrain", () => {
  const MINUTE_MS = 60_000;

  test("asks first when a tool called gbrain in the last minutes, and starts after the yes", async () => {
    const ctx = homeWithGbrain();
    const { updater, events } = harness(ctx, { lastToolCallAt: () => ctx.now().getTime() - 2 * MINUTE_MS });
    await expect(updater.apply({ trigger: "manual" })).rejects.toMatchObject({ code: "tool_in_use" });
    // Nothing started: no check, no stop, no backup
    expect(events).toEqual([]);
    expect(updater.status().inProgress).toBeNull();

    const result = await (await updater.apply({ trigger: "manual", isBusyConfirmed: true })).done;
    expect(result.state).toBe("updated");
    expect(readInstalledGbrain(ctx)?.version).toBe(NEW.version);
  });

  test("does not ask when the last call is older than the quiet time, when none was seen, or when nothing is known", async () => {
    for (const lastToolCallAt of [() => Date.now() - QUIET_MS - MINUTE_MS, () => null, undefined]) {
      const ctx = homeWithGbrain();
      const { updater } = harness(ctx, { lastToolCallAt });
      expect((await (await updater.apply({ trigger: "manual" })).done).state).toBe("updated");
    }
  });

  test("answers up to date before it asks anything", async () => {
    const ctx = homeWithGbrain();
    const { updater } = harness(ctx, { lastToolCallAt: () => Date.now() }, OLD);
    await expect(updater.apply({ trigger: "manual" })).rejects.toMatchObject({ code: "up_to_date" });
  });

  test("the engine route passes the confirmation: refused with tool_in_use first, started with isBusyConfirmed", async () => {
    const ctx = homeWithGbrain();
    const { updater, queue } = harness(ctx, { lastToolCallAt: () => Date.now() - MINUTE_MS });
    const handler = createEngineHandler({ ctx, token: "t", queue, server: { snapshot: () => ({ state: "running", pid: 1, port: 3131, version: null, lastError: null }) }, gbrainUpdate: updater });
    const post = async (body: object) =>
      (await handler(new Request(`http://127.0.0.1${ENGINE_API_PREFIX}/gbrain/update/apply`, { method: "POST", headers: { [ENGINE_TOKEN_HEADER]: "t" }, body: JSON.stringify(body) }))).json() as Promise<{ ok: boolean; code: string }>;
    expect(await post({})).toMatchObject({ ok: false, code: "tool_in_use" });
    expect(await post({ isBusyConfirmed: true })).toMatchObject({ ok: true, code: "started" });
    // Let the started job finish before the temp home goes out of use
    while (updater.isBusy) await Bun.sleep(10);
    expect(readInstalledGbrain(ctx)?.version).toBe(NEW.version);
  });
});

describe("which server output counts as an AI tool's call", () => {
  const DISPATCH = "[gbrain-serve] dispatch op=get_stats args_sha256=44136fa355b3678a";

  test("a line caused by a call gbrain-dock sent itself is matched out; the rest is someone else's call", () => {
    resetOwnToolCalls();
    const activity = new ServerActivity();
    const base = 1_000_000;
    // The metrics sample sends get_stats; its line arrives 40 ms later
    noteOwnToolCall(base);
    activity.noteOutput(DISPATCH, base + 40);
    expect(activity.lastExternalToolCallAt()).toBeNull();
    // The quiet gate of automatic updates still sees both kinds
    expect(activity.lastActivityAt(null)).toBe(base + 40);

    // Another client's call, nothing of gbrain-dock's near it
    activity.noteOutput(DISPATCH, base + 60_000);
    expect(activity.lastExternalToolCallAt()).toBe(base + 60_000);
  });

  test("one own call explains one line only: a second line at the same moment is an AI tool's", () => {
    resetOwnToolCalls();
    const activity = new ServerActivity();
    noteOwnToolCall(5_000_000);
    activity.noteOutput(DISPATCH, 5_000_020);
    activity.noteOutput(DISPATCH, 5_000_030);
    expect(activity.lastExternalToolCallAt()).toBe(5_000_030);
  });

  test("an own call that never reached the server does not hide a call much later", () => {
    resetOwnToolCalls();
    const activity = new ServerActivity();
    noteOwnToolCall(9_000_000);
    activity.noteOutput(DISPATCH, 9_030_000);
    expect(activity.lastExternalToolCallAt()).toBe(9_030_000);
  });
});
