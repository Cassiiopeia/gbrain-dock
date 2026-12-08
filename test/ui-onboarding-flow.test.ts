import { describe, expect, test } from "bun:test";
import { ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import type { Ctx } from "../src/core/context.ts";
import { OnboardingFlow } from "../src/onboarding/flow.ts";
import type { FlowStepId, FlowTask, FlowView, HealthView, StepResult } from "../src/onboarding/types.ts";
import { HealthWatch } from "../src/onboarding/watch.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { makeEngineClient } from "../src/serve/client.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { createUiApi } from "../src/ui/api.ts";
import { createEngineAdapter } from "../src/ui/engine-adapter.ts";
import { createMockAdapter } from "../src/ui/mock/store.ts";
import { createUiHandler, serveUiMount } from "../src/ui/server.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";

const TOKEN = "ui-flow-token-0123456789";
const FLOW_IDS: FlowStepId[] = ["check", "ports", "bun", "gbrain-install", "brain", "ollama", "ollama-model", "serve", "harness", "autostart"];

type Requester = (method: string, path: string, opts?: { body?: unknown; origin?: string }) => Promise<Response>;

function requester(handler: (req: Request) => Promise<Response>, port: number): Requester {
  const host = `127.0.0.1:${port}`;
  return (method, path, opts = {}) => {
    const headers: Record<string, string> = { host, [ENGINE_TOKEN_HEADER]: TOKEN };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (opts.origin) headers.origin = opts.origin;
    return handler(new Request(`http://${host}${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }));
  };
}

async function data<T>(response: Promise<Response>): Promise<{ status: number; body: { ok: boolean; code?: string; data: T } }> {
  const resolved = await response;
  return { status: resolved.status, body: await resolved.json() };
}

function mockUi(opts: { now?: () => number } = {}) {
  const PORT = 39134;
  const adapter = createMockAdapter(opts);
  return { ui: requester(createUiHandler({ api: createUiApi(adapter), token: TOKEN, port: () => PORT }), PORT), adapter };
}

describe("mock install flow", () => {
  test("starts idle with the ten engine steps and their English labels", async () => {
    const { adapter } = mockUi();
    const flow = await adapter.getFlow();
    expect(flow.status).toBe("idle");
    expect(flow.steps.map((step) => step.id)).toEqual(FLOW_IDS);
    expect(flow.steps.map((step) => step.label)).toEqual(["Check", "Ports", "bun runtime", "Install gbrain", "Brain and AI settings", "Ollama", "Embedding model", "Start the gbrain server", "Connect AI tools", "Autostart"]);
    expect(flow.steps.every((step) => step.status === "pending" && step.manual.length > 0)).toBe(true);
  });

  test("steps advance with the clock, show download progress, and end done", async () => {
    let now = 1_000_000;
    const { adapter } = mockUi({ now: () => now });
    const started = await adapter.startFlow();
    expect(started.status).toBe("running");
    expect(started.currentStep).toBe("check");
    expect(started.trigger).toBe("onboarding");

    now += 1200 + 600 + 600 + 1750;
    const midway = await adapter.getFlow();
    expect(midway.currentStep).toBe("gbrain-install");
    const running = midway.steps.find((step) => step.id === "gbrain-install")!;
    expect(running.status).toBe("running");
    expect(running.progress?.pct).toBe(50);
    expect(midway.steps.find((step) => step.id === "bun")!.status).toBe("skipped");
    expect(midway.pct).toBeGreaterThan(0);
    expect(midway.pct).toBeLessThan(100);
    await expect(adapter.startFlow()).rejects.toMatchObject({ code: "already_running" });

    now += 60_000;
    const done = await adapter.getFlow();
    expect(done.status).toBe("done");
    expect(done.pct).toBe(100);
    expect(done.finishedAt).not.toBeNull();
    expect((await adapter.getFlow()).status).toBe("done");
  });

  test("a key containing fail fails the optional model step, the run goes on and ends partial; a retry from it finishes", async () => {
    let now = 5_000_000;
    const { adapter } = mockUi({ now: () => now });
    await adapter.saveApiKey("sk-mock-fail-0123456789");
    await adapter.startFlow();
    now += 60_000;
    const partial = await adapter.getFlow();
    expect(partial.status).toBe("partial");
    expect(partial.failedStep).toBeNull();
    expect(partial.pct).toBe(100);
    expect(partial.steps.find((step) => step.id === "ollama-model")).toMatchObject({ status: "failed", optional: true });
    expect(partial.steps.find((step) => step.id === "ollama")!.status).toBe("done");
    expect(partial.steps.find((step) => step.id === "serve")!.status).toBe("done");
    expect(partial.steps.find((step) => step.id === "autostart")!.status).toBe("skipped");

    const retry = await adapter.startFlow("ollama-model");
    expect(retry.status).toBe("running");
    expect(retry.steps.find((step) => step.id === "ollama")!.status).toBe("done");
    now += 60_000;
    expect((await adapter.getFlow()).status).toBe("done");
  });

  test("repair runs the flow as repair; the next health view sees the started server", async () => {
    let now = 9_000_000;
    const { adapter } = mockUi({ now: () => now });
    await adapter.controlServer("stop");
    const broken = await adapter.checkHealth();
    expect(broken.ok).toBe(false);
    expect(broken.items.find((item) => item.id === "serve")!.ok).toBe(false);

    const repair = await adapter.repairHealth();
    expect(repair.trigger).toBe("repair");
    expect((await adapter.getHealth()).lastRepairAt).not.toBeNull();
    now += 60_000;
    expect((await adapter.getFlow()).status).toBe("done");
    const healed = await adapter.getHealth();
    expect(healed.ok).toBe(true);
    expect((await adapter.getStatus()).serverState).toBe("running");
  });
});

describe("UI routes for the flow and the health watch", () => {
  test("flow and health routes answer through the mock", async () => {
    const { ui } = mockUi();
    expect((await data<FlowView>(ui("GET", "/api/onboarding/flow"))).body.data.status).toBe("idle");
    const started = await data<FlowView>(ui("POST", "/api/onboarding/flow", { body: {} }));
    expect(started.body.data.status).toBe("running");
    const busy = await data<FlowView>(ui("POST", "/api/onboarding/flow", { body: { from: "bun" } }));
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe("already_running");
    expect((await data<HealthView>(ui("GET", "/api/health"))).body.data.items[0].id).toBe("api-key");
    expect((await data<HealthView>(ui("POST", "/api/health/check", { body: {} }))).body.data.checkedAt).not.toBeNull();
    expect((await data<FlowView>(ui("POST", "/api/health/repair", { body: {} }))).status).toBe(409);
  });

  test("bad bodies and foreign origins are refused", async () => {
    const { ui } = mockUi();
    expect((await ui("POST", "/api/onboarding/flow", { body: { from: 3 } })).status).toBe(400);
    expect((await ui("POST", "/api/onboarding/flow", { body: { from: "nope" } })).status).toBe(400);
    expect((await ui("POST", "/api/onboarding/flow", { body: {}, origin: "http://evil.example" })).status).toBe(403);
    expect((await ui("POST", "/api/health/repair", { body: {}, origin: "http://evil.example" })).status).toBe(403);
    expect((await ui("POST", "/api/health/check")).status).toBe(400);
  });
});

/** Engine with a real OnboardingFlow and HealthWatch over stub tasks, the UI mounted as `gbrain-dock serve` does. */
function engineWithFlow(ctx: Ctx, opts: { failAt?: FlowStepId; hasKey?: boolean } = {}) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const tasks: FlowTask[] = FLOW_IDS.map((id) => ({
    id,
    label: `label ${id}`,
    manual: `manual ${id}`,
    async run() {
      if (id === "ports") await gate;
      return id === opts.failAt ? { ok: false, detail: `${id} broke` } : { ok: true, detail: `${id} ok`, skipped: id === "bun" };
    },
    check: async (): Promise<StepResult> => ({ ok: id !== "serve", detail: id === "serve" ? "gbrain stopped" : "fine" }),
  }));
  const hasApiKey = () => opts.hasKey !== false;
  const flow = new OnboardingFlow({ tasks, hasApiKey });
  const watch = new HealthWatch({ tasks, flow, hasApiKey, tickMs: 0 });
  const handler = createEngineHandler({
    ctx,
    token: TOKEN,
    queue: new MaintenanceQueue(null),
    server: { snapshot: () => ({ state: "running", pid: 4242, port: ctx.config.port, version: "0.0.0-test", lastError: null }) },
    fetch: fakeFetch({}),
    loadUpdate: async () => null,
    onboarding: { flow, watch },
    ui: serveUiMount(ctx, TOKEN),
  });
  const host = `127.0.0.1:${ctx.config.uiPort}`;
  const adapter = createEngineAdapter({ ctx, client: makeEngineClient(`http://${host}/api/v1`, TOKEN, async (url, init) => handler(new Request(url, init))) });
  return { flow, adapter, release, ui: requester(handler, ctx.config.uiPort) };
}

describe("engine adapter for the flow and the health watch", () => {
  test("start, already running, failure and retry map from the engine routes", async () => {
    const { flow, adapter, release } = engineWithFlow(tempCtx(), { failAt: "harness" });
    expect((await adapter.getFlow()).status).toBe("idle");
    const started = await adapter.startFlow();
    expect(started.status).toBe("running");
    await expect(adapter.startFlow()).rejects.toMatchObject({ code: "already_running", message: expect.stringContaining("Setup is already running") });
    await expect(adapter.repairHealth()).rejects.toMatchObject({ code: "already_running" });
    release();
    await flow.idle();
    const failed = await adapter.getFlow();
    expect(failed.status).toBe("failed");
    expect(failed.failedStep).toBe("harness");
    expect(failed.steps.find((step) => step.id === "harness")!.manual).toBe("manual harness");
    expect(failed.steps.find((step) => step.id === "bun")!.status).toBe("skipped");

    const retry = await adapter.startFlow("harness");
    expect(retry.status).toBe("running");
    expect(retry.steps.find((step) => step.id === "serve")!.status).toBe("done");
    await flow.idle();
  });

  test("without a key the flow waits in needs_api_key", async () => {
    const { adapter } = engineWithFlow(tempCtx(), { hasKey: false });
    expect((await adapter.startFlow()).status).toBe("needs_api_key");
    expect((await adapter.getFlow()).status).toBe("needs_api_key");
  });

  test("health check and repair go through the UI routes", async () => {
    const { flow, ui, release } = engineWithFlow(tempCtx());
    release();
    const checked = await data<HealthView>(ui("POST", "/api/health/check", { body: {} }));
    expect(checked.status).toBe(200);
    expect(checked.body.data.ok).toBe(false);
    expect(checked.body.data.items.find((item) => item.id === "serve")).toMatchObject({ ok: false, detail: "gbrain stopped" });
    expect((await data<HealthView>(ui("GET", "/api/health"))).body.data.checkedAt).toBe(checked.body.data.checkedAt);
    const repair = await data<FlowView>(ui("POST", "/api/health/repair", { body: {} }));
    expect(repair.status).toBe(200);
    expect(repair.body.data.trigger).toBe("repair");
    await flow.idle();
    expect((await data<FlowView>(ui("GET", "/api/onboarding/flow"))).body.data.status).toBe("done");
  });

  test("an engine without the flow answers 501 not_available", async () => {
    const ctx = tempCtx();
    const handler = createEngineHandler({
      ctx,
      token: TOKEN,
      queue: new MaintenanceQueue(null),
      server: { snapshot: () => ({ state: "running", pid: 1, port: ctx.config.port, version: "0", lastError: null }) },
      fetch: fakeFetch({}),
      loadUpdate: async () => null,
      ui: serveUiMount(ctx, TOKEN),
    });
    const ui = requester(handler, ctx.config.uiPort);
    for (const [method, path] of [["GET", "/api/onboarding/flow"], ["GET", "/api/health"]] as const) {
      const answer = await data(ui(method, path));
      expect(answer.status).toBe(501);
      expect(answer.body.code).toBe("not_available");
    }
  });
});
