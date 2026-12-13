import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runSetup } from "../src/commands/setup.ts";
import { trayState } from "../src/commands/serve.ts";
import { mcpUrl, type Ctx } from "../src/core/context.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { applyPlan } from "../src/harness/executor.ts";
import { claudeModule } from "../src/harness/claude.ts";
import type { HarnessCtx } from "../src/harness/types.ts";
import { claimPortChange, isTakenByOther, pickPort, readPortChange, recordPortChange, rewireHarnesses, type PortAssignDeps } from "../src/serve/port-assign.ts";
import { findFreePort } from "../src/serve/ports.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { serverPidPath, supervisorPath, writeServerPid } from "../src/serve/runtime.ts";
import { GbrainServer, type SpawnFn } from "../src/serve/server.ts";
import { startSupervisor } from "../src/serve/supervisor.ts";
import { mapEngineStatus } from "../src/ui/engine-adapter.ts";
import { portChangeAlert } from "../src/ui/port-change-alert.ts";
import { fakeFetch, fakeGbrain, tempCtx } from "./engine-helpers.ts";

const TOKEN = "tok-port-move-123456";
const FOREIGN = { type: "http", url: "http://127.0.0.1:3293/mcp", headers: { Authorization: "Bearer user-own-token" } };

const harnessCtx = async (c: Ctx): Promise<HarnessCtx> => ({ ...c, mcp: { url: mcpUrl(c), token: TOKEN }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: null }) } });
/** First port from start that is neither busy nor avoided (no real sockets). */
const stubFree = (busy: number[]) => async (start: number, avoid: number[]) => {
  for (let port = start; port < start + 20; port++) if (!avoid.includes(port) && !busy.includes(port)) return port;
  return null;
};

/** Temp home with two Claude profiles: gbrain-dock installed the default one; .claude-b holds a gbrain entry the user wrote. */
async function wiredHome(): Promise<{ ctx: Ctx; defaultConfig: string; foreignConfig: string; foreignText: string }> {
  const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
  mkdirSync(join(ctx.home, ".claude"), { recursive: true });
  writeFileSync(join(ctx.home, ".claude", "settings.json"), "{}");
  writeFileSync(join(ctx.home, ".claude.json"), JSON.stringify({ mcpServers: {} }, null, 2));
  mkdirSync(join(ctx.home, ".claude-b"), { recursive: true });
  writeFileSync(join(ctx.home, ".claude-b", "settings.json"), "{}");
  const foreignText = JSON.stringify({ mcpServers: { gbrain: FOREIGN } }, null, 2);
  writeFileSync(join(ctx.home, ".claude-b", ".claude.json"), foreignText);
  const hctx = await harnessCtx(ctx);
  const target = claudeModule.detect(hctx).find((t) => t.id === "default")!;
  await applyPlan(hctx, await claudeModule.plan(hctx, target, "install"));
  return { ctx, defaultConfig: join(ctx.home, ".claude.json"), foreignConfig: join(ctx.home, ".claude-b", ".claude.json"), foreignText };
}

const gbrainEntryUrl = (file: string) => JSON.parse(readFileSync(file, "utf8")).mcpServers.gbrain.url;
const savedConfig = (ctx: Ctx) => JSON.parse(readFileSync(join(ctx.stateDir, "config.json"), "utf8"));

describe("automatic port move", () => {
  test("setup: a taken gbrain port is replaced, saved and written into the gbrain-dock-installed MCP entry; the user's entry is untouched", async () => {
    const { ctx, defaultConfig, foreignConfig, foreignText } = await wiredHome();
    expect(gbrainEntryUrl(defaultConfig)).toBe("http://127.0.0.1:3293/mcp");
    const ports: PortAssignDeps = { inUse: async (port) => port === 3293, freePort: stubFree([3293]), isAlive: () => false, harnessCtx };
    const run = await runSetup({ ...ctx, apply: true }, {}, { gbrain: fakeGbrain(() => ({}), false), fetch: fakeFetch({}), ports });
    const step = run.steps.find((s) => s.id === "config")!;
    expect(step.outcome).toBe("done");
    expect(step.detail).toContain("gbrain port 3293 -> 3294");
    expect(savedConfig(ctx).port).toBe(3294);
    expect(savedConfig(ctx).uiPort).toBe(3292);
    expect(gbrainEntryUrl(defaultConfig)).toBe("http://127.0.0.1:3294/mcp");
    expect(readFileSync(foreignConfig, "utf8")).toBe(foreignText);
    const notice = readPortChange(ctx)!;
    expect(notice.changes).toEqual([{ name: "port", from: 3293, to: 3294 }]);
    expect(notice.rewired).toEqual(["claude-code:default"]);
    expect(notice.failed).toEqual([]);
  });

  test("an entry left as is (edited by hand) counts as not rewired", async () => {
    const { ctx, defaultConfig } = await wiredHome();
    const edited = JSON.parse(readFileSync(defaultConfig, "utf8"));
    edited.mcpServers.gbrain.headers = { "X-Mine": "1" };
    writeFileSync(defaultConfig, JSON.stringify(edited, null, 2));
    ctx.config.port = 3294;
    const result = await rewireHarnesses(ctx, { harnessCtx });
    expect(result).toEqual({ rewired: [], failed: ["claude-code:default"] });
    expect(gbrainEntryUrl(defaultConfig)).toBe("http://127.0.0.1:3293/mcp");
  });

  test("setup leaves ports alone when they are free or held by this gbrain-dock", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    writeJsonAtomic(supervisorPath(ctx), { pid: 4242, uiPort: 3292, port: 3293, startedAt: "" });
    const ports: PortAssignDeps = { inUse: async () => true, freePort: stubFree([]), isAlive: (pid) => pid === 4242, harnessCtx };
    const run = await runSetup({ ...ctx, apply: true }, {}, { gbrain: fakeGbrain(() => ({}), false), fetch: fakeFetch({}), ports });
    expect(run.steps.find((s) => s.id === "config")!.detail).not.toContain("move");
    expect(savedConfig(ctx)).toMatchObject({ port: 3293, uiPort: 3292 });
    expect(readPortChange(ctx)).toBeNull();
  });

  test("own ports are not taken and are never picked as a replacement", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    writeJsonAtomic(supervisorPath(ctx), { pid: 4242, uiPort: 3292, port: 3293, startedAt: "" });
    writeJsonAtomic(serverPidPath(ctx), { pid: 4343, port: 3294, startedAt: "" });
    const deps: PortAssignDeps = { inUse: async () => true, isAlive: (pid) => pid === 4242 || pid === 4343, freePort: stubFree([]) };
    expect(await isTakenByOther(ctx, 3293, deps)).toBe(false);
    expect(await isTakenByOther(ctx, 3294, deps)).toBe(false);
    expect(await isTakenByOther(ctx, 3299, deps)).toBe(true);
    expect(await pickPort(ctx, "port", deps)).toBe(3295);
    // A dead supervisor's ports are not ours any more.
    expect(await isTakenByOther(ctx, 3293, { ...deps, isAlive: () => false })).toBe(true);
  });

  test("gbrain server: a port held by another program moves the server, rewires and records the notice; nothing is killed", async () => {
    const { ctx, defaultConfig, foreignConfig, foreignText } = await wiredHome();
    const spawned: string[][] = [];
    const killed: number[] = [];
    let healthyPort = 0;
    let exit!: (code: number) => void;
    const proc: ProcessOps = { isAlive: () => false, commandLine: async () => null, killTree: async (pid) => (killed.push(pid), exit(1)) };
    const spawn: SpawnFn = (cmd) => {
      spawned.push(cmd);
      healthyPort = Number(cmd[cmd.indexOf("--port") + 1]);
      return { pid: 9001, exited: new Promise((resolve) => (exit = resolve)) };
    };
    const server = new GbrainServer(ctx, {
      proc,
      spawn,
      health: async (port) => (port === healthyPort ? { ok: true, version: "0.60.test", answered: true } : { ok: false, version: null, answered: false }),
      portInUse: async (port) => port === 3293 || port === healthyPort,
      freePort: stubFree([3293]),
      harnessCtx,
      locate: () => ({ bun: "bun", cli: "cli.ts" }),
      apiKey: async () => null,
      timing: { startTimeoutMs: 2000, healthIntervalMs: 30, backoffBaseMs: 5, backoffMaxMs: 10, portRecheckMs: 20 },
    });
    await server.start();
    expect(server.snapshot()).toMatchObject({ state: "running", port: 3294, conflict: null });
    expect(spawned.length).toBe(1);
    expect(spawned[0]).toContain("3294");
    expect(killed).toEqual([]);
    expect(ctx.config.port).toBe(3294);
    expect(savedConfig(ctx).port).toBe(3294);
    expect(gbrainEntryUrl(defaultConfig)).toBe("http://127.0.0.1:3294/mcp");
    expect(readFileSync(foreignConfig, "utf8")).toBe(foreignText);
    const notice = readPortChange(ctx)!;
    expect(notice).toMatchObject({ changes: [{ name: "port", from: 3293, to: 3294 }], rewired: ["claude-code:default"], failed: [], shownBy: process.pid });

    const alert = portChangeAlert(notice)!;
    expect(alert.title).toBe("Port changed automatically: gbrain 3293 -> 3294 (used by another program)");
    expect(alert.detail).toContain("Tools reconnected to the new port: 1.");
    expect(alert.detail).toContain("Restart open AI-tool sessions.");
    expect(alert.command).toBeUndefined();
    const tray = trayState({ server }, notice);
    expect(tray.health).toBe("running");
    expect(tray.tooltip).toContain("gbrain 3294");
    expect(tray.tooltip!.length).toBeLessThanOrEqual(63);
    const status = mapEngineStatus(
      { version: "x", home: ctx.home, server: server.snapshot(), ollama: { reachable: true, model: true }, apiKey: { stored: true }, llm: { ready: true, needsKey: true }, queue: { running: null, queued: [], recent: [] }, update: { auto: false, current: "x", latest: null } } as never,
      ctx.config,
      [],
      null,
      new Date(),
      notice,
    );
    expect(status.alert?.title).toContain("3293 -> 3294");
    await server.stop();
  });

  test("gbrain server: our own gbrain still closing on the port is waited for, never moved", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    writeServerPid(ctx, { pid: 4242, port: 3293, startedAt: new Date().toISOString() });
    let closingChecks = 3;
    const ownAlive = (pid: number) => pid === 4242 && closingChecks-- > 0;
    let relocated = false;
    let healthyPort = 0;
    let exit!: (code: number) => void;
    const proc: ProcessOps = { isAlive: ownAlive, commandLine: async () => null, killTree: async () => exit(0) };
    const spawn: SpawnFn = (cmd) => {
      healthyPort = Number(cmd[cmd.indexOf("--port") + 1]);
      return { pid: 9002, exited: new Promise((resolve) => (exit = resolve)) };
    };
    const server = new GbrainServer(ctx, {
      proc,
      spawn,
      health: async (port) => (port === healthyPort ? { ok: true, version: "0.60.test", answered: true } : { ok: false, version: null, answered: false }),
      portInUse: async (port) => port === 3293 && closingChecks > 0,
      freePort: stubFree([3293]),
      relocate: async () => ((relocated = true), 3294),
      locate: () => ({ bun: "bun", cli: "cli.ts" }),
      apiKey: async () => null,
      timing: { startTimeoutMs: 2000, healthIntervalMs: 30, backoffBaseMs: 5, backoffMaxMs: 10, portRecheckMs: 20 },
    });
    await server.start();
    expect(relocated).toBe(false);
    expect(server.snapshot()).toMatchObject({ state: "running", port: 3293, conflict: null });
    expect(readPortChange(ctx)).toBeNull();
    await server.stop();
  });

  test("gbrain server: with no free port the conflict is reported as before and nothing is saved", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    const spawned: string[][] = [];
    const server = new GbrainServer(ctx, {
      proc: { isAlive: () => false, commandLine: async () => null, killTree: async () => {} },
      spawn: (cmd) => (spawned.push(cmd), { pid: 1, exited: new Promise(() => {}) }),
      health: async () => ({ ok: false, version: null, answered: false }),
      portInUse: async () => true,
      freePort: async () => null,
      harnessCtx,
      locate: () => ({ bun: "bun", cli: "cli.ts" }),
      apiKey: async () => null,
      timing: { backoffBaseMs: 5, backoffMaxMs: 10, portRecheckMs: 20 },
    });
    await server.start();
    expect(server.snapshot()).toMatchObject({ state: "failed", port: 3293, conflict: { port: 3293, holder: "other", suggestedPort: null } });
    expect(server.lastError).toContain("gbrain-dock config --set port=<free port> --apply");
    expect(spawned).toEqual([]);
    expect(savedConfig(ctx).port).toBe(3293);
    expect(readPortChange(ctx)).toBeNull();
    await server.stop();
  });

  test("supervisor: a UI port held by another program moves the engine API and web UI to a free port", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    const free = (await findFreePort(3340, [3292, 3293]))!;
    // The mock child ends when it is killed, like a real one.
    let endChild: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => (endChild = resolve));
    const sup = await startSupervisor(ctx, {
      uiPortInUse: async (port) => port === 3292,
      freePort: async () => free,
      harnessCtx,
      server: {
        proc: { isAlive: () => false, commandLine: async () => null, killTree: async () => endChild(0) },
        spawn: () => ({ pid: 9002, exited }),
        health: async () => ({ ok: false, version: null, answered: false }),
        portInUse: async () => false,
        locate: () => ({ bun: "bun", cli: "cli.ts" }),
        apiKey: async () => null,
        timing: { startTimeoutMs: 100 },
      },
      ui: null,
      stopPollMs: 50,
    });
    try {
      expect(sup.uiPort).toBe(free);
      expect(savedConfig(ctx).uiPort).toBe(free);
      expect(readPortChange(ctx)).toMatchObject({ changes: [{ name: "uiPort", from: 3292, to: free }], shownBy: process.pid });
      expect(JSON.parse(readFileSync(supervisorPath(ctx), "utf8")).uiPort).toBe(free);
    } finally {
      await sup.stop("test");
    }
  });

  test("a notice is shown by one supervisor run and dropped at the next start", () => {
    const ctx = tempCtx();
    recordPortChange(ctx, { change: { name: "port", from: 3131, to: 3133 }, rewired: ["omp:default"], failed: [] });
    expect(claimPortChange(ctx, 100)!.shownBy).toBe(100);
    // The same run adds a second move to the same notice.
    recordPortChange(ctx, { change: { name: "uiPort", from: 3132, to: 3134 }, rewired: ["pi:default"], failed: ["codex:default"] }, 100);
    const merged = readPortChange(ctx)!;
    expect(merged.changes.map((c) => c.name)).toEqual(["port", "uiPort"]);
    expect(merged.rewired).toEqual(["omp:default", "pi:default"]);
    expect(portChangeAlert(merged)!.command).toBe("gbrain-dock harness install --apply");
    expect(claimPortChange(ctx, 100)).not.toBeNull();
    expect(claimPortChange(ctx, 200)).toBeNull();
    expect(readPortChange(ctx)).toBeNull();
  });
});
