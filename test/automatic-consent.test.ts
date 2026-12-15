// What runs without a button press (serve start, health check, repair, saving a model) must not connect or install

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { harnessCommand } from "../src/commands/harness.ts";
import { OnboardingFlow } from "../src/onboarding/flow.ts";
import { buildFlowTasks } from "../src/onboarding/flow-tasks.ts";
import { HealthWatch } from "../src/onboarding/watch.ts";
import { syncManagedHarnesses } from "../src/serve/harness-sync.ts";
import { tempCtx } from "./engine-helpers.ts";

const TOOL_FILES: Record<string, string> = {
  ".claude/settings.json": "{}\n",
  ".codex/config.toml": "",
  ".cursor/mcp.json": "{}\n",
  ".omp/agent/mcp.json": "{}\n",
  ".pi/agent/mcp.json": "{}\n",
};

/** Every file of the tool folders with its content */
function toolSnapshot(home: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (folder: string) => {
    if (!existsSync(join(home, folder))) return;
    for (const entry of readdirSync(join(home, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else out[path] = readFileSync(join(home, path), "utf8");
    }
  };
  for (const folder of [".claude", ".codex", ".cursor", ".omp", ".pi"]) walk(folder);
  return out;
}

function pcWithTools() {
  const ctx = tempCtx({ config: { port: 3291, uiPort: 3292 } });
  for (const [file, content] of Object.entries(TOOL_FILES)) {
    mkdirSync(dirname(join(ctx.home, file)), { recursive: true });
    writeFileSync(join(ctx.home, file), content);
  }
  const snapshot = { state: "running" as const, pid: 1, port: 3291, version: "0.9", lastError: null, conflict: null };
  const tasks = buildFlowTasks({ ctx, exclusive: (_label, fn) => fn(), server: { snapshot: () => snapshot }, restartServer: () => {} });
  return { ctx, tasks, flow: new OnboardingFlow({ tasks }) };
}

describe("automatic runs", () => {
  test("a fresh PC is left untouched: no flow starts and no AI tool file changes", async () => {
    const { ctx, tasks, flow } = pcWithTools();
    const before = toolSnapshot(ctx.home);
    await syncManagedHarnesses(ctx, { log: () => {} });
    const watch = new HealthWatch({ tasks, flow, tickMs: 0, isSetUp: () => false });
    await watch.check({ repair: true });
    await watch.check({ repair: true });
    await tasks.find((task) => task.id === "harness")!.run(() => {});
    expect(flow.view().status).toBe("idle");
    expect(toolSnapshot(ctx.home)).toEqual(before);
  });

  test("on a set-up PC only tools connected through gbrain-dock are kept; a disconnected one stays disconnected", async () => {
    const { ctx, tasks } = pcWithTools();
    const before = toolSnapshot(ctx.home);
    const applied = { ...ctx, apply: true };
    await harnessCommand(applied, { action: "apply", harness: "cursor", profile: join(ctx.home, ".cursor") });
    await harnessCommand(applied, { action: "apply", harness: "pi", profile: join(ctx.home, ".pi", "agent") });
    await harnessCommand(applied, { action: "remove", harness: "pi", profile: join(ctx.home, ".pi", "agent") });
    const connected = toolSnapshot(ctx.home);
    await syncManagedHarnesses(ctx, { log: () => {} });
    await tasks.find((task) => task.id === "harness")!.run(() => {});
    expect(toolSnapshot(ctx.home)).toEqual(connected);
    expect(connected[".claude/settings.json"]).toBe(before[".claude/settings.json"]);
    expect(Object.keys(connected)).not.toContain(".codex/AGENTS.md");
  });

  test("the model screen does not start the install when a model is saved", () => {
    const source = readFileSync(join(import.meta.dir, "..", "assets", "ui", "views", "onboarding.js"), "utf8");
    const saved = source.slice(source.indexOf("onSaved:"), source.indexOf("data-go-settings]"));
    expect(saved).toContain("loadAndDraw");
    expect(saved).not.toContain("startFlow");
  });
});
