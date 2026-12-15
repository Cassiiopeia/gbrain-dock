import { describe, expect, test } from "bun:test";
import { ENGINE_ROUTES, ENGINE_TOKEN_HEADER, ok, type CommandResult } from "../src/core/contract.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { onboardCommand, progressLine } from "../src/commands/onboard.ts";
import { OnboardingFlow, flowPct } from "../src/onboarding/flow.ts";
import { buildFlowTasks, type FlowServices } from "../src/onboarding/flow-tasks.ts";
import type { FlowTask, FlowView, OnboardingStep } from "../src/onboarding/types.ts";
import { HealthWatch } from "../src/onboarding/watch.ts";
import type { ServerSnapshot } from "../src/serve/server.ts";
import type { EngineClient } from "../src/serve/client.ts";
import { tempCtx } from "./engine-helpers.ts";

function task(id: FlowTask["id"], run: FlowTask["run"], check?: FlowTask["check"]): FlowTask {
  return { id, label: id, manual: `manual ${id}`, run, check };
}

const okTask = (id: FlowTask["id"], order: string[], skipped = false) => task(id, async () => (order.push(id), { ok: true, detail: `${id} done`, skipped }));

describe("OnboardingFlow", () => {
  test("waits for the API key before running anything", async () => {
    const order: string[] = [];
    const flow = new OnboardingFlow({ tasks: [okTask("check", order)], hasApiKey: () => false });
    expect(flow.view().status).toBe("needs_api_key");
    const { done } = flow.start();
    expect((await done).status).toBe("needs_api_key");
    expect(order).toEqual([]);
  });

  test("withoutLlm runs the install steps although no language model is set up", async () => {
    const order: string[] = [];
    const flow = new OnboardingFlow({ tasks: [okTask("check", order)], hasApiKey: () => false });
    expect((await flow.start({ withoutLlm: true }).done).status).toBe("done");
    expect(order).toEqual(["check"]);
  });

  test("runs the steps in order and marks the ones with nothing to do as skipped", async () => {
    const order: string[] = [];
    const flow = new OnboardingFlow({ tasks: [okTask("check", order), okTask("bun", order, true), okTask("gbrain-install", order)], hasApiKey: () => true });
    const final = await flow.start().done;
    expect(order).toEqual(["check", "bun", "gbrain-install"]);
    expect(final.status).toBe("done");
    expect(final.steps.map((step) => step.status)).toEqual(["done", "skipped", "done"]);
    expect(final.pct).toBe(100);
  });

  test("a failed step stops the flow with its manual text; a retry runs from that step and keeps earlier results", async () => {
    const order: string[] = [];
    let attempts = 0;
    const flaky = task("ollama", async () => (order.push("ollama"), ++attempts === 1 ? { ok: false, detail: "download failed" } : { ok: true, detail: "installed" }));
    const flow = new OnboardingFlow({ tasks: [okTask("bun", order), flaky, okTask("ollama-model", order)], hasApiKey: () => true });
    const failed = await flow.start().done;
    expect(failed.status).toBe("failed");
    expect(failed.failedStep).toBe("ollama");
    expect(failed.steps[1]).toMatchObject({ status: "failed", detail: "download failed", manual: "manual ollama" });
    expect(failed.steps[2].status).toBe("pending");

    const retried = await flow.start({ from: "ollama" }).done;
    expect(retried.status).toBe("done");
    expect(order).toEqual(["bun", "ollama", "ollama", "ollama-model"]);
  });

  test("a step that throws fails like one that reports failure", async () => {
    const flow = new OnboardingFlow({ tasks: [task("bun", async () => Promise.reject(new Error("boom")))], hasApiKey: () => true });
    const final = await flow.start().done;
    expect(final.steps[0]).toMatchObject({ status: "failed", detail: "boom" });
  });

  test("refuses a second start while running and reports the running step's progress", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = task("bun", async (report) => {
      report({ phase: "bun: download", pct: 50 });
      await gate;
      return { ok: true, detail: "ok" };
    });
    const flow = new OnboardingFlow({ tasks: [slow, okTask("gbrain-install", [])], hasApiKey: () => true });
    const { done } = flow.start();
    await Bun.sleep(5);
    const view = flow.view();
    expect(view.status).toBe("running");
    expect(view.currentStep).toBe("bun");
    expect(view.steps[0].progress?.pct).toBe(50);
    expect(view.pct).toBe(25);
    expect(() => flow.start()).toThrow(/already running/);
    release();
    expect((await done).status).toBe("done");
  });

  test("flowPct counts finished steps fully", () => {
    const base = { label: "", detail: "", progress: null, manual: "" };
    expect(flowPct([{ ...base, id: "bun", status: "done" }, { ...base, id: "ollama", status: "pending" }])).toBe(50);
  });
});

function fakeStep(id: string, state: { installed: boolean; fail?: boolean }): OnboardingStep & { installs: number } {
  const step = {
    id,
    label: id,
    manual: `manual ${id}`,
    installs: 0,
    async check() {
      return state.installed ? { ok: true, detail: `${id} present` } : { ok: false, detail: `${id} missing` };
    },
    async install(_ctx: unknown, opts: { onProgress?: (p: { phase: string; pct: number | null }) => void } = {}) {
      step.installs++;
      opts.onProgress?.({ phase: `${id}: download`, pct: 40 });
      if (state.fail) return { ok: false, detail: `${id} download failed` };
      state.installed = true;
      return { ok: true, detail: `${id} installed` };
    },
  };
  return step;
}

function services(overrides: Partial<FlowServices> = {}): FlowServices & { snapshot: ServerSnapshot } {
  const snapshot: ServerSnapshot = { state: "running", pid: 1, port: 3291, version: "0.9", lastError: null, conflict: null };
  return {
    snapshot,
    ctx: tempCtx({ config: { port: 3291, uiPort: 3292 } }),
    exclusive: (_label, fn) => fn(),
    server: { snapshot: () => snapshot },
    restartServer: () => {},
    harness: async (_ctx, apply) => ok("harness apply", apply ? "applied" : "up_to_date", apply ? { results: [], optedOut: ["claude:off"] } : { plans: [], optedOut: ["claude:off"] }),
    ...overrides,
  };
}

describe("flow tasks", () => {
  test("an install step installs only what is missing, with progress, and checks again", async () => {
    const bun = fakeStep("bun", { installed: true });
    const gbrain = fakeStep("gbrain-install", { installed: false });
    const tasks = buildFlowTasks(services({ steps: { bun, "gbrain-install": gbrain } }));
    const progress: unknown[] = [];
    const bunResult = await tasks.find((t) => t.id === "bun")!.run((p) => progress.push(p));
    expect(bunResult).toMatchObject({ ok: true, skipped: true });
    const gbrainResult = await tasks.find((t) => t.id === "gbrain-install")!.run((p) => progress.push(p));
    expect(gbrainResult).toMatchObject({ ok: true, detail: "gbrain-install installed" });
    expect(bun.installs).toBe(0);
    expect(gbrain.installs).toBe(1);
    expect(progress).toEqual([{ phase: "gbrain-install: download", pct: 40 }]);
  });

  test("a failed install reports the installer's reason", async () => {
    const model = fakeStep("ollama-model", { installed: false, fail: true });
    const tasks = buildFlowTasks(services({ steps: { "ollama-model": model } }));
    expect(await tasks.find((t) => t.id === "ollama-model")!.run(() => {})).toEqual({ ok: false, detail: "ollama-model download failed" });
  });

  test("the steps run in the documented order", () => {
    expect(buildFlowTasks(services()).map((t) => t.id)).toEqual(["check", "ports", "bun", "gbrain-install", "brain", "ollama", "ollama-model", "serve", "harness", "autostart"]);
  });

  test("harness connection leaves profiles the user turned off alone and says so", async () => {
    const harness = buildFlowTasks(services()).find((t) => t.id === "harness")!;
    const result = await harness.run(() => {});
    expect(result).toMatchObject({ ok: true, skipped: true });
    expect(result.detail).toContain("1 switched off by you left alone");
    expect((await harness.check!()).ok).toBe(true);
  });

  test("harness check fails when a profile needs a connection", async () => {
    const svc = services({ harness: async () => ok("harness apply", "plan", { plans: [{ target: { harness: "claude", id: "a" }, steps: [{ op: "json_set" }] }, { target: { harness: "omp", id: "b" }, steps: [{ op: "skip" }] }], optedOut: [] }) });
    const check = await buildFlowTasks(svc).find((t) => t.id === "harness")!.check!();
    expect(check).toEqual({ ok: false, detail: "profiles to connect: 1" });
  });

  test("serve starts a stopped server and waits until it runs", async () => {
    const svc = services({ pollMs: 1 });
    svc.snapshot.state = "stopped";
    let restarts = 0;
    svc.restartServer = () => {
      restarts++;
      svc.snapshot.state = "starting";
      setTimeout(() => (svc.snapshot.state = "running"), 5);
    };
    const result = await buildFlowTasks(svc).find((t) => t.id === "serve")!.run(() => {});
    expect(restarts).toBe(1);
    expect(result).toMatchObject({ ok: true });
    expect(result.detail).toBe("gbrain server running (port 3291, 0.9)");
  });

  test("serve fails with the server's own error", async () => {
    const svc = services({ pollMs: 1 });
    svc.snapshot.state = "stopped";
    svc.restartServer = () => {
      svc.snapshot.state = "starting";
      setTimeout(() => Object.assign(svc.snapshot, { state: "failed", lastError: "gbrain exited 1" }), 5);
    };
    expect(await buildFlowTasks(svc).find((t) => t.id === "serve")!.run(() => {})).toEqual({ ok: false, detail: "could not start the gbrain server: gbrain exited 1" });
  });

  test("gbrain-dock's own Ollama being down fails the Ollama check, not the server's; serve starts it again", async () => {
    let state = "stopped";
    const ollama = { start: async () => void (state = "running"), snapshot: () => ({ state, userStopped: false }) };
    const present = fakeStep("ollama", { installed: true });
    const svc = services({ ollama, steps: { ollama: present }, fetch: async () => Promise.reject(new TypeError("ECONNREFUSED")) });
    svc.ctx.config.ollama.manage = true;
    await Bun.write(`${svc.ctx.stateDir}/config.json`, JSON.stringify({ port: 3291, uiPort: 3292, ollama: { manage: true } }));
    const tasks = buildFlowTasks(svc);
    const serve = tasks.find((t) => t.id === "serve")!;
    const ollamaCheck = await tasks.find((t) => t.id === "ollama")!.check!();
    expect(ollamaCheck.ok).toBe(false);
    expect(ollamaCheck.detail).toContain("Ollama is stopped");
    expect(await serve.check!()).toEqual({ ok: true, detail: "gbrain server running (port 3291)" });
    const result = await serve.run(() => {});
    expect(result).toMatchObject({ ok: true });
    expect(result.detail).toContain("Ollama started (running)");
    expect((await tasks.find((t) => t.id === "ollama")!.check!()).ok).toBe(true);
  });

  test("serve starts the gbrain server even when Ollama cannot start (keyword search only)", async () => {
    const ollama = { start: async () => Promise.reject(new Error("ollama.exe not found")), snapshot: () => ({ state: "failed", userStopped: false }) };
    const svc = services({ ollama, pollMs: 1, fetch: async () => Promise.reject(new TypeError("ECONNREFUSED")) });
    await Bun.write(`${svc.ctx.stateDir}/config.json`, JSON.stringify({ port: 3291, uiPort: 3292, ollama: { manage: true } }));
    svc.snapshot.state = "stopped";
    svc.restartServer = () => {
      svc.snapshot.state = "starting";
      setTimeout(() => (svc.snapshot.state = "running"), 5);
    };
    const result = await buildFlowTasks(svc).find((t) => t.id === "serve")!.run(() => {});
    expect(result.ok).toBe(true);
    expect(result.detail).toBe("gbrain server running (port 3291, 0.9); Ollama failed to start, semantic search off: ollama.exe not found");
  });

  test("sign-in start is never registered in an isolated run", async () => {
    const result = await buildFlowTasks(services()).find((t) => t.id === "autostart")!.run(() => {});
    expect(result).toEqual({ ok: true, detail: "not registered (isolated run)", skipped: true });
  });
});

describe("HealthWatch", () => {
  const checkTask = (id: FlowTask["id"], state: { ok: boolean }) => task(id, async () => ((state.ok = true), { ok: true, detail: "fixed" }), async () => ({ ok: state.ok, detail: state.ok ? "fine" : "missing" }));

  test("reports every watched item and repairs a missing one with the flow", async () => {
    const ollama = { ok: false };
    const tasks = [checkTask("ollama", ollama)];
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => true });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => true, tickMs: 0 });
    const first = await watch.check({ repair: true });
    expect(first.ok).toBe(false);
    expect(first.items.map((item) => [item.id, item.ok])).toEqual([["api-key", true], ["ollama", false]]);
    expect(flow.isRunning).toBe(true);
    expect(flow.view().trigger).toBe("repair");
    await flow.idle();
    await Bun.sleep(5);
    expect(watch.view().ok).toBe(true);
  });

  test("a run started elsewhere (onboarding) makes the watch check again when it ends", async () => {
    const ollama = { ok: false };
    const tasks = [checkTask("ollama", ollama)];
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => true });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => true, tickMs: 0 });
    expect((await watch.check()).ok).toBe(false);
    await flow.start({ trigger: "onboarding" }).done;
    await Bun.sleep(5);
    expect(watch.view().ok).toBe(true);
  });

  test("without an API key nothing is repaired", async () => {
    const tasks = [checkTask("ollama", { ok: false })];
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => false });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => false, tickMs: 0 });
    await watch.check({ repair: true });
    expect(flow.isRunning).toBe(false);
  });

  test("after a failed automatic repair the next one waits for the backoff; the button does not", async () => {
    const tasks = [task("ollama", async () => ({ ok: false, detail: "still broken" }), async () => ({ ok: false, detail: "missing" }))];
    let runs = 0;
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => true, log: (line) => line.startsWith("install flow started") && runs++ });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => true, tickMs: 0, repairBackoffMs: 60_000 });
    await watch.check({ repair: true });
    await flow.idle();
    await Bun.sleep(5);
    await watch.check({ repair: true });
    expect(runs).toBe(1);
    expect(watch.view().repairHeld).toContain("last automatic repair failed");
    watch.repair();
    await flow.idle();
    expect(runs).toBe(2);
  });
});

function fakeEngine(views: FlowView[]): EngineClient & { calls: string[] } {
  const calls: string[] = [];
  let index = 0;
  return {
    base: "test",
    calls,
    async call<T>(method: string, path: string, body?: unknown): Promise<CommandResult<T>> {
      calls.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      if (path === "/onboarding/flow") return ok("onboarding", "status", views[Math.min(index++, views.length - 1)] as T);
      if (path === "/onboarding/flow/start") return ok("onboarding", "started", views[0] as T);
      return ok("setup", "applied", {} as T);
    },
  };
}

function view(status: FlowView["status"], stepStatus: "running" | "done" | "failed", pct: number): FlowView {
  return {
    status,
    steps: [{ id: "ollama", label: "Ollama", status: stepStatus, detail: stepStatus === "failed" ? "download failed" : "", progress: stepStatus === "running" ? { phase: "ollama: download", pct: 30 } : null, manual: "extract the zip by hand" }],
    currentStep: stepStatus === "running" ? "ollama" : null,
    failedStep: stepStatus === "failed" ? "ollama" : null,
    pct,
    trigger: "cli",
    startedAt: null,
    finishedAt: null,
  };
}

describe("gbrain-dock onboard", () => {
  test("stores the key, starts the flow in the running engine and prints progress until done", async () => {
    const ctx = tempCtx();
    const keyFile = `${ctx.home}/key.txt`;
    await Bun.write(keyFile, "sk-test\n");
    const engine = fakeEngine([view("running", "running", 30), view("done", "done", 100)]);
    const lines: string[] = [];
    const opened: string[] = [];
    const result = await onboardCommand(ctx, { command: "onboard", positionals: [], flags: { "api-key-file": keyFile } }, { connect: async () => engine, progress: (line) => lines.push(line), pollMs: 1, openUrl: (url) => opened.push(url) });
    expect(result.ok).toBe(true);
    expect(result.code).toBe("done");
    expect(engine.calls.slice(0, 2)).toEqual(['PUT /secrets/api-key {"value":"sk-test"}', 'POST /onboarding/flow/start {"trigger":"cli","withoutLlm":true}']);
    expect(lines[0]).toBe("[ 30%] > Ollama: ollama: download 30%");
    // The finished flow hands over to the management window on the dashboard.
    expect(opened).toEqual([`http://127.0.0.1:${ctx.config.uiPort}/`]);
  });

  test("a failed step fails the command with the retry and the manual text", async () => {
    const engine = fakeEngine([view("failed", "failed", 50)]);
    const result = await onboardCommand(tempCtx(), { command: "onboard", positionals: [], flags: {} }, { connect: async () => engine, progress: () => {}, pollMs: 1 });
    expect(result.ok).toBe(false);
    expect(result.error?.message).toBe("Ollama: download failed");
    expect(result.next).toBe("gbrain-dock onboard --from ollama  (retry), or by hand: extract the zip by hand");
  });

  test("progressLine shows the step detail when there is no progress", () => {
    expect(progressLine(view("failed", "failed", 50))).toBe("[ 50%] x Ollama: download failed");
  });
});

describe("engine routes", () => {
  test("flow and health routes answer through the supervisor's flow and watch, and are listed in ENGINE_ROUTES", async () => {
    const tasks = [task("bun", async () => ({ ok: true, detail: "present", skipped: true }), async () => ({ ok: true, detail: "present" }))];
    let hasKey = false;
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => hasKey });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => hasKey, tickMs: 0 });
    const handler = createEngineHandler({
      ctx: tempCtx(),
      token: "t0k",
      queue: new MaintenanceQueue(null),
      server: { snapshot: () => ({ state: "running", pid: 1, port: 3197, version: "v", lastError: null, conflict: null }) },
      onboarding: { flow, watch },
    });
    const call = async (method: string, path: string, body?: unknown) =>
      (await handler(new Request(`http://127.0.0.1/api/v1${path}`, { method, headers: { [ENGINE_TOKEN_HEADER]: "t0k" }, body: body ? JSON.stringify(body) : undefined }))).json() as Promise<CommandResult<FlowView>>;
    expect((await call("POST", "/onboarding/flow/start", {})).code).toBe("needs_api_key");
    hasKey = true;
    expect((await call("POST", "/onboarding/flow/start", {})).data?.status).toBe("running");
    await flow.idle();
    expect((await call("GET", "/onboarding/flow")).data?.status).toBe("done");
    const health = (await call("POST", "/health/check")) as unknown as CommandResult<{ ok: boolean }>;
    expect(health.data?.ok).toBe(true);
    for (const path of ["/onboarding/flow", "/onboarding/flow/start", "/health", "/health/check", "/health/repair"]) expect(ENGINE_ROUTES.some((route) => route.path === `/api/v1${path}`)).toBe(true);
  });
});

describe("manual texts", () => {
  test("Windows paths in the step manuals keep their backslashes", async () => {
    const { ollamaStep } = await import("../src/onboarding/steps/ollama.ts");
    const { modelStep } = await import("../src/onboarding/steps/model.ts");
    expect(ollamaStep.manual).toContain(String.raw`%LOCALAPPDATA%\Programs\Ollama`);
    expect(modelStep.manual).toContain(String.raw`%USERPROFILE%\.ollama\models\manifests\registry.ollama.ai`);
  });
});

describe("gbrain-dock onboard arguments", () => {
  test("--from takes the step id as its value", async () => {
    const { parseArgs } = await import("../src/cli.ts");
    expect(parseArgs(["onboard", "--from", "gbrain-install"]).flags.from).toBe("gbrain-install");
  });
});
