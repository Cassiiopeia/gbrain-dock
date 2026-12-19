// The answer about a gbrain the user already runs: which jobs may run, what is blocked, and that nothing changes before an answer.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../src/core/config.ts";
import type { Ctx } from "../src/core/context.ts";
import { existingGbrainStatePath, saveExistingGbrainChoice } from "../src/onboarding/existing-gbrain-choice.ts";
import { existingGbrainJobPolicy } from "../src/onboarding/existing-gbrain-hold.ts";
import { existingGbrainRoutes, refuseUpdateOfUsersGbrain } from "../src/serve/api-existing-gbrain.ts";
import { JobRunner, type DockJob, type JobHook } from "../src/serve/job-runner.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const ALL_JOBS: DockJob[] = ["scheduler", "summaries", "backfill", "watch", "toolFileSync", "toolServer", "gbrainUpdate"];

/** Hooks that only record what the runner did, in order. */
function recordingHooks(): { hooks: Record<DockJob, JobHook>; events: string[] } {
  const events: string[] = [];
  const hooks = Object.fromEntries(ALL_JOBS.map((job) => [job, { start: () => void events.push(`start ${job}`), stop: () => void events.push(`stop ${job}`) }])) as Record<DockJob, JobHook>;
  return { hooks, events };
}

/** A fresh view of config.json per request, like the engine API. */
const freshCtx = (ctx: Ctx): Ctx => ({ ...ctx, config: loadConfig(ctx.stateDir) });

describe("what may run beside a gbrain the user installed first", () => {
  test("no answer yet: every job is held, nothing is blocked, and no file is written", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const policy = existingGbrainJobPolicy(ctx);
    expect(policy).toMatchObject({ isHeld: true, choice: null, isUpdateBlocked: false });
    expect(policy.enabledJobs.size).toBe(0);
    expect(() => readFileSync(existingGbrainStatePath(ctx))).toThrow();
  });

  test("use as is: only the jobs switched on may run, and the gbrain Update is blocked", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is", ["scheduler", "scheduler", "watch"]);
    const policy = existingGbrainJobPolicy(ctx);
    expect([...policy.enabledJobs].sort()).toEqual(["scheduler", "watch"]);
    expect(policy).toMatchObject({ isHeld: true, choice: "use-as-is", isUpdateBlocked: true });
  });

  test("decide later keeps every job off, whatever was switched on before", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is", ["scheduler"]);
    saveExistingGbrainChoice(ctx, "later", ["scheduler"]);
    expect(existingGbrainJobPolicy(ctx).enabledJobs.size).toBe(0);
    expect(existingGbrainJobPolicy(ctx).isUpdateBlocked).toBe(false);
  });

  test("a brain gbrain-dock made (paths.gbrainHome) or a gbrain it installed is never held", () => {
    const made = homeWithGbrain({ isUserInstalled: true, config: { paths: { gbrainHome: "/tmp/dock-made-brain" } } });
    expect(existingGbrainJobPolicy(freshCtx(made)).isHeld).toBe(false);
    expect(existingGbrainJobPolicy(homeWithGbrain({ isUserInstalled: false })).isHeld).toBe(false);
  });
});

describe("starting and stopping the jobs by the answer", () => {
  test("held: nothing starts; one job switched on: only that one; switched off again: it stops", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const { hooks, events } = recordingHooks();
    const logged: string[] = [];
    const runner = new JobRunner(ctx, hooks, (line) => logged.push(line));
    runner.apply();
    expect(events).toEqual([]);
    saveExistingGbrainChoice(ctx, "use-as-is", ["scheduler"]);
    runner.apply();
    runner.apply();
    expect(events).toEqual(["start scheduler"]);
    saveExistingGbrainChoice(ctx, "use-as-is", []);
    runner.apply();
    expect(events).toEqual(["start scheduler", "stop scheduler"]);
    // One line per change, not one per call
    expect(logged.length).toBe(3);
    expect(logged[0]).toContain("jobs held");
  });

  test("a gbrain gbrain-dock manages: every job runs, including the automatic gbrain update", () => {
    const { hooks, events } = recordingHooks();
    new JobRunner(homeWithGbrain({ isUserInstalled: false }), hooks, () => {}).apply();
    expect(events.sort()).toEqual(ALL_JOBS.map((job) => `start ${job}`).sort());
  });
});

describe("the answer through the engine routes", () => {
  const post = (routes: ReturnType<typeof existingGbrainRoutes>, body: unknown) => routes["POST /existing-gbrain/choose"]!(new Request("http://127.0.0.1/x", { method: "POST", body: JSON.stringify(body) }), new URL("http://127.0.0.1/x"));
  const routesFor = (ctx: Ctx, events: string[] = []) => existingGbrainRoutes({ requestCtx: (apply) => ({ ...freshCtx(ctx), apply }), applyJobPolicy: () => void events.push("apply"), restartServer: () => void events.push("restart"), probes: { listProcesses: async () => [], readScheduledTasks: async () => null, inUse: async () => false } });

  test("GET changes nothing: no state file appears", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const view = await routesFor(ctx)["GET /existing-gbrain"]!(new Request("http://127.0.0.1/x"), new URL("http://127.0.0.1/x"));
    expect(view.ok).toBe(true);
    expect(() => readFileSync(existingGbrainStatePath(ctx))).toThrow();
  });

  test("use-as-is saves the jobs and applies the policy; an unknown job name is refused", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const events: string[] = [];
    const routes = routesFor(ctx, events);
    await expect(post(routes, { choice: "use-as-is", jobs: ["delete-everything"] })).rejects.toMatchObject({ code: "bad_request" });
    expect(events).toEqual([]);
    const answered = await post(routes, { choice: "use-as-is", jobs: ["scheduler"] });
    expect(answered.ok).toBe(true);
    expect(events).toEqual(["apply"]);
    expect(existingGbrainJobPolicy(ctx).enabledJobs.has("scheduler")).toBe(true);
  });

  test("separate points gbrain-dock at a brain folder of its own and leaves the user's brain config alone", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const brainConfigBefore = readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8");
    const events: string[] = [];
    await post(routesFor(ctx, events), { choice: "separate" });
    expect(events).toEqual(["restart", "apply"]);
    expect(loadConfig(ctx.stateDir).paths.gbrainHome).toBe(join(ctx.stateDir, "brain-home"));
    expect(readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")).toBe(brainConfigBefore);
    expect(existingGbrainJobPolicy(freshCtx(ctx)).isHeld).toBe(false);
  });

  test("there is nothing to answer when no gbrain of the user's is there", async () => {
    await expect(post(routesFor(homeWithGbrain({ isUserInstalled: false })), { choice: "later" })).rejects.toMatchObject({ code: "not_applicable" });
  });

  test("the gbrain Update is refused for a gbrain kept as is, and allowed again after another answer", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).toThrow(/does not update it/);
    saveExistingGbrainChoice(ctx, "later");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).not.toThrow();
  });
});

describe("the server switch follows the first start", () => {
  test("a switch answered after the start starts and stops the server; the first apply does not touch it", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is", ["toolServer"]);
    const { hooks, events } = recordingHooks();
    let isStartDone = false;
    // Like the supervisor: the hook acts only after the first apply (the first server start waits for Ollama)
    hooks.toolServer = { start: () => void (isStartDone && events.push("server start")), stop: () => void events.push("server stop") };
    const runner = new JobRunner(ctx, hooks, () => {});
    runner.apply();
    isStartDone = runner.hasApplied;
    expect(events.filter((event) => event.startsWith("server"))).toEqual([]);
    saveExistingGbrainChoice(ctx, "use-as-is", []);
    runner.apply();
    expect(events).toContain("server stop");
    saveExistingGbrainChoice(ctx, "use-as-is", ["toolServer"]);
    runner.apply();
    expect(events).toContain("server start");
  });
});
