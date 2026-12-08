import { describe, expect, test } from "bun:test";
import { ok, type CommandResult } from "../src/core/contract.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { onboardCommand } from "../src/commands/onboard.ts";
import { MaintenanceRunner } from "../src/maintenance/runner.ts";
import { OnboardingFlow } from "../src/onboarding/flow.ts";
import { buildFlowTasks, type FlowServices } from "../src/onboarding/flow-tasks.ts";
import type { FlowTask, FlowView, OnboardingStep, StepResult } from "../src/onboarding/types.ts";
import { HealthWatch } from "../src/onboarding/watch.ts";
import type { EngineClient } from "../src/serve/client.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import type { ServerSnapshot } from "../src/serve/server.ts";
import { queueStaleEmbed } from "../src/serve/supervisor.ts";
import { tempCtx } from "./engine-helpers.ts";

function task(id: FlowTask["id"], run: FlowTask["run"], extra: Partial<FlowTask> = {}): FlowTask {
  return { id, label: id, manual: `manual ${id}`, run, ...extra };
}

const okTask = (id: FlowTask["id"], order: string[]) => task(id, async () => (order.push(id), { ok: true, detail: `${id} done` }));

function brokenStep(id: string): OnboardingStep {
  return {
    id,
    label: id,
    manual: `manual ${id}`,
    check: async () => ({ ok: false, detail: `${id} missing` }),
    install: async () => ({ ok: false, detail: `${id} download failed` }),
  };
}

function services(overrides: Partial<FlowServices> = {}): FlowServices {
  const snapshot: ServerSnapshot = { state: "running", pid: 1, port: 3291, version: "0.9", lastError: null, conflict: null };
  return {
    ctx: tempCtx({ config: { port: 3291, uiPort: 3292 } }),
    exclusive: (_label, fn) => fn(),
    server: { snapshot: () => snapshot },
    restartServer: () => {},
    harness: async (_ctx, apply) => ok("harness apply", apply ? "applied" : "up_to_date", apply ? { results: [{ harness: "claude", target: "a", results: [{ outcome: "applied" }] }] } : { plans: [] }),
    ...overrides,
  };
}

describe("optional steps (Ollama, embedding model)", () => {
  test("only Ollama and the embedding model are optional", () => {
    const optional = buildFlowTasks(services()).filter((t) => t.optional).map((t) => t.id);
    expect(optional).toEqual(["ollama", "ollama-model"]);
  });

  test("a failed optional step does not stop the flow; the run ends partial at 100%", async () => {
    const order: string[] = [];
    const ollama = task("ollama", async () => (order.push("ollama"), { ok: false, detail: "download failed" }), { optional: true });
    const flow = new OnboardingFlow({ tasks: [okTask("bun", order), ollama, okTask("serve", order), okTask("harness", order), okTask("autostart", order)], hasApiKey: () => true });
    const final = await flow.start().done;
    expect(order).toEqual(["bun", "ollama", "serve", "harness", "autostart"]);
    expect(final.status).toBe("partial");
    expect(final.failedStep).toBeNull();
    expect(final.pct).toBe(100);
    expect(final.steps[1]).toMatchObject({ status: "failed", optional: true, detail: "download failed", manual: "manual ollama" });
    expect(final.steps.slice(2).map((step) => step.status)).toEqual(["done", "done", "done"]);
  });

  test("retrying the optional step after a partial run ends done; a still failing retry stays partial", async () => {
    let attempts = 0;
    const ollama = task("ollama", async () => (++attempts < 2 ? { ok: false, detail: "download failed" } : { ok: true, detail: "installed" }), { optional: true });
    const model = task("ollama-model", async () => ({ ok: attempts >= 2, detail: attempts >= 2 ? "pulled" : "no Ollama" }), { optional: true });
    const flow = new OnboardingFlow({ tasks: [okTask("bun", []), ollama, model, okTask("serve", [])], hasApiKey: () => true });
    expect((await flow.start().done).status).toBe("partial");
    const again = await flow.start({ from: "ollama-model" }).done;
    expect(again.status).toBe("partial");
    expect(again.steps[1]).toMatchObject({ status: "failed", optional: true });
    expect((await flow.start({ from: "ollama" }).done).status).toBe("done");
  });

  test("with the real flow tasks, Ollama and the model failing still start the server, connect the AI tools and set sign-in start", async () => {
    const tasks = buildFlowTasks(services({ steps: { ollama: brokenStep("ollama"), "ollama-model": brokenStep("ollama-model") } }));
    const wanted = new Set(["ollama", "ollama-model", "serve", "harness", "autostart"]);
    const flow = new OnboardingFlow({ tasks: tasks.filter((t) => wanted.has(t.id)), hasApiKey: () => true });
    const final = await flow.start().done;
    expect(final.status).toBe("partial");
    expect(final.steps.map((step) => [step.id, step.status])).toEqual([
      ["ollama", "failed"],
      ["ollama-model", "failed"],
      ["serve", "skipped"],
      ["harness", "done"],
      ["autostart", "skipped"],
    ]);
    expect(final.steps[0].detail).toBe("ollama download failed");
    expect(final.steps[2].detail).toBe("gbrain server running (port 3291, 0.9)");
    expect(final.steps[3].detail).toBe("profiles connected: 1. Restart open AI tools to apply");
  });

  test("gbrain-dock onboard reports a partial run as success with the retry for semantic search", async () => {
    const view: FlowView = {
      status: "partial",
      steps: [{ id: "ollama", label: "Ollama", status: "failed", optional: true, detail: "download failed", progress: null, manual: "extract the zip" }],
      currentStep: null,
      failedStep: null,
      pct: 100,
      trigger: "cli",
      startedAt: null,
      finishedAt: null,
    };
    const engine: EngineClient = { base: "test", call: async <T>() => ok("onboarding", "status", view as T) as CommandResult<T> };
    const result = await onboardCommand(tempCtx(), { command: "onboard", positionals: [], flags: { status: true } }, { connect: async () => engine });
    expect(result.ok).toBe(true);
    expect(result.code).toBe("partial");
    expect(result.next).toBe("semantic search is off (keyword search only): gbrain-dock onboard --from ollama  (retry), or by hand: extract the zip");
  });
});

describe("embedding recovery", () => {
  function watched(state: { ollama: boolean; model: boolean; brain?: boolean }) {
    const check = (id: FlowTask["id"], ok: () => boolean): FlowTask => task(id, async () => ({ ok: true, detail: "" }), { check: async (): Promise<StepResult> => ({ ok: ok(), detail: "" }) });
    return [check("brain", () => state.brain ?? true), check("ollama", () => state.ollama), check("ollama-model", () => state.model)];
  }

  function watchOver(tasks: FlowTask[], onEmbeddingRestored: () => void, repairBackoffMs?: number) {
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => true });
    return { flow, watch: new HealthWatch({ tasks, flow, hasApiKey: () => true, tickMs: 0, onEmbeddingRestored, repairBackoffMs }) };
  }

  test("queues the stale embed once when Ollama and the model work again", async () => {
    const state = { ollama: false, model: false };
    let queued = 0;
    const { watch } = watchOver(watched(state), () => queued++);
    await watch.check();
    expect(queued).toBe(0);
    state.ollama = true;
    await watch.check();
    expect(queued).toBe(0);
    state.model = true;
    await watch.check();
    await watch.check();
    expect(queued).toBe(1);
  });

  test("nothing is queued when embedding never broke, or broke before the brain existed", async () => {
    let queued = 0;
    await watchOver(watched({ ollama: true, model: true }), () => queued++).watch.check();
    const first = { ollama: false, model: false, brain: false };
    const { watch } = watchOver(watched(first), () => queued++);
    await watch.check();
    Object.assign(first, { ollama: true, model: true, brain: true });
    await watch.check();
    expect(queued).toBe(0);
  });

  test("a refused queue (a maintenance run is going) is tried again on the next check", async () => {
    const state = { ollama: false, model: true };
    let calls = 0;
    const { watch } = watchOver(watched(state), () => {
      if (++calls === 1) throw new Error("a maintenance run is still running");
    });
    await watch.check();
    state.ollama = true;
    await watch.check();
    await watch.check();
    await watch.check();
    expect(calls).toBe(2);
  });

  test("a partial install run counts as embedding down, so the later recovery queues the embed", async () => {
    const state = { ollama: false, model: false };
    let queued = 0;
    const tasks = watched(state).map((t) => (t.id === "brain" ? t : { ...t, optional: true, run: async () => ({ ok: false, detail: "blocked" }) }));
    const { flow, watch } = watchOver(tasks, () => queued++);
    expect((await flow.start().done).status).toBe("partial");
    await Bun.sleep(5);
    Object.assign(state, { ollama: true, model: true });
    await watch.check();
    expect(queued).toBe(1);
  });

  test("an automatic repair that ends partial waits for the backoff like a failed one", async () => {
    const tasks = watched({ ollama: false, model: false }).map((t) => (t.id === "brain" ? t : { ...t, optional: true, run: async () => ({ ok: false, detail: "blocked" }) }));
    let runs = 0;
    const flow = new OnboardingFlow({ tasks, hasApiKey: () => true, log: (line) => line.startsWith("install flow started") && runs++ });
    const watch = new HealthWatch({ tasks, flow, hasApiKey: () => true, tickMs: 0, repairBackoffMs: 60_000 });
    await watch.check({ repair: true });
    await flow.idle();
    await Bun.sleep(5);
    await watch.check({ repair: true });
    expect(runs).toBe(1);
    expect(watch.view().repairHeld).toContain("last automatic repair failed");
  });

  test("the queued job is one maintenance run of gbrain embed --stale", async () => {
    const ctx = tempCtx();
    const calls: string[][] = [];
    const gbrain: GbrainRunner = { locate: () => ({ bun: "bun", cli: "cli" }), run: async (args) => (calls.push(args), { exitCode: 0, stdout: "", stderr: "", json: null }) };
    const maintenance = new MaintenanceRunner(ctx, { queue: new MaintenanceQueue(null), gbrain });
    queueStaleEmbed(maintenance);
    expect(maintenance.status().running?.trigger).toBe("recovery");
    expect(() => queueStaleEmbed(maintenance)).toThrow(/still running/);
    while (maintenance.isRunning) await Bun.sleep(1);
    expect(calls).toEqual([["embed", "--stale"]]);
    expect(maintenance.status().last?.steps.map((step) => [step.name, step.result])).toEqual([["embed", "ok"]]);
  });
});
