import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { parseArgs } from "../src/cli.ts";
import { brainConfigPath } from "../src/core/brain.ts";
import type { Ctx } from "../src/core/context.ts";
import { secretPath } from "../src/core/secrets.ts";
import { launchCommand, supervisorCommand, type DetachedChild, type LaunchDeps } from "../src/commands/launch.ts";
import { trayState } from "../src/commands/serve.ts";
import type { EngineClient } from "../src/serve/client.ts";
import { readPortChange } from "../src/serve/port-assign.ts";
import { findFreePort, isPortInUse } from "../src/serve/ports.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { supervisorPath } from "../src/serve/runtime.ts";
import { GbrainServer, type SpawnFn } from "../src/serve/server.ts";
import { startSupervisor } from "../src/serve/supervisor.ts";
import { portConflictAlert } from "../src/ui/engine-adapter.ts";
import { tempCtx } from "./engine-helpers.ts";

const fakeEngine = { base: "http://127.0.0.1:0/api/v1", call: async () => ({ ok: true }) } as unknown as EngineClient;

function markSetUp(ctx: Ctx): void {
  mkdirSync(join(ctx.stateDir, "secrets"), { recursive: true });
  writeFileSync(secretPath(ctx, "api-key"), "x");
  mkdirSync(join(ctx.gbrainHome, ".gbrain"), { recursive: true });
  writeFileSync(brainConfigPath(ctx), JSON.stringify({ engine: "postgres" }));
}

function launcher(ctx: Ctx, opts: { runningAfter?: number; uiPortBusy?: boolean; exitEarly?: boolean; noFreePort?: boolean } = {}) {
  const opened: string[] = [];
  const spawned: string[][] = [];
  let connects = 0;
  const deps: LaunchDeps = {
    connect: async () => {
      connects++;
      return opts.runningAfter !== undefined && connects > opts.runningAfter ? fakeEngine : null;
    },
    portInUse: async (port) => !!opts.uiPortBusy && port === ctx.config.uiPort,
    freePort: async (start) => (opts.noFreePort ? null : start + 1),
    isAlive: () => false,
    harnessCtx: async (c) => ({ ...c, mcp: { url: "http://127.0.0.1:0/mcp", token: null }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: null }) } }),
    spawnDetached: (cmd): DetachedChild => {
      spawned.push(cmd);
      return { pid: 777, exited: opts.exitEarly ? Promise.resolve(3) : new Promise(() => {}) };
    },
    openUrl: (url) => opened.push(url),
    self: ["C:\\gbrain-dock\\gbrain-dock.exe"],
    waitTimeoutMs: 2000,
    pollMs: 5,
  };
  return { deps, opened, spawned };
}

describe("no-argument launcher", () => {
  test("no arguments means launch; help stays available", () => {
    expect(parseArgs([]).command).toBe("launch");
    expect(parseArgs(["--home", "C:\\t"]).command).toBe("launch");
    expect(parseArgs(["--home", "C:\\t"]).flags.home).toBe("C:\\t");
    expect(parseArgs(["--version"]).command).toBe("version");
    expect(parseArgs(["-v"]).command).toBe("version");
    expect(parseArgs(["-h"]).command).toBe("help");
    expect(parseArgs(["status", "--version"]).command).toBe("status");
    expect(parseArgs(["--help"]).command).toBe("help");
    expect(parseArgs(["help"]).command).toBe("help");
  });

  test("a running supervisor is only opened, on the onboarding view when no API key is stored", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    writeJsonAtomic(supervisorPath(ctx), { pid: 4242, uiPort: 3292, port: 3293, startedAt: "" });
    const l = launcher(ctx, { runningAfter: 0 });
    const result = await launchCommand(ctx, parseArgs(["--home", ctx.home]), l.deps);
    expect(result.code).toBe("opened");
    expect(l.spawned).toEqual([]);
    expect(l.opened).toEqual(["http://127.0.0.1:3292/#onboarding"]);
    expect(result.data).toMatchObject({ started: false, supervisorPid: 4242, view: "onboarding" });
  });

  test("without a supervisor it starts serve --tray detached and windowless, waits for the UI, then opens the dashboard", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    markSetUp(ctx);
    const l = launcher(ctx, { runningAfter: 3 });
    const result = await launchCommand(ctx, parseArgs(["--home", ctx.home]), l.deps);
    expect(result.ok).toBe(true);
    expect(result.code).toBe("started");
    expect(l.spawned.length).toBe(1);
    const cmd = l.spawned[0];
    if (process.platform === "win32") expect(cmd.slice(0, 2)).toEqual([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe"), "--headless"]);
    expect(cmd.slice(-5)).toEqual(["C:\\gbrain-dock\\gbrain-dock.exe", "serve", "--tray", "--home", ctx.home]);
    expect(l.opened).toEqual(["http://127.0.0.1:3292/"]);
  });

  test("first run without a brain opens onboarding after starting", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    const l = launcher(ctx, { runningAfter: 1 });
    const result = await launchCommand(ctx, parseArgs([]), l.deps);
    expect(result.code).toBe("started");
    expect(l.opened).toEqual(["http://127.0.0.1:3292/#onboarding"]);
  });

  test("a UI port held by another program moves gbrain-dock to a free port: saved, started and opened there", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    markSetUp(ctx);
    const l = launcher(ctx, { uiPortBusy: true, runningAfter: 1 });
    const result = await launchCommand(ctx, parseArgs([]), l.deps);
    expect(result.code).toBe("started");
    expect(result.data).toMatchObject({ uiPortMoved: { from: 3292, to: 3294 } });
    expect(JSON.parse(readFileSync(join(ctx.stateDir, "config.json"), "utf8")).uiPort).toBe(3294);
    expect(l.spawned.length).toBe(1);
    expect(l.opened).toEqual(["http://127.0.0.1:3294/"]);
    expect(readPortChange(ctx)!.changes).toEqual([{ name: "uiPort", from: 3292, to: 3294 }]);
  });

  test("a taken UI port with no free port to move to is reported; nothing is started or opened", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    const l = launcher(ctx, { uiPortBusy: true, noFreePort: true });
    const error = await launchCommand(ctx, parseArgs([]), l.deps).catch((e) => e);
    expect(error.code).toBe("ui_port_in_use");
    expect(error.message).toContain("no free port");
    expect(error.hint).toContain("gbrain-dock config --set uiPort=");
    expect(l.spawned).toEqual([]);
    expect(l.opened).toEqual([]);
    expect(ctx.config.uiPort).toBe(3292);
  });

  test("a UI port held by this gbrain-dock's own supervisor still starting is waited for, not moved", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    writeJsonAtomic(supervisorPath(ctx), { pid: 4242, uiPort: 3292, port: 3293, startedAt: "" });
    const l = launcher(ctx, { uiPortBusy: true, runningAfter: 1 });
    l.deps.isAlive = (pid) => pid === 4242;
    const result = await launchCommand(ctx, parseArgs([]), l.deps);
    expect(result.data).toMatchObject({ started: false, uiPortMoved: null });
    expect(l.spawned).toEqual([]);
    expect(l.opened).toEqual(["http://127.0.0.1:3292/#onboarding"]);
  });

  test("a supervisor that exits before the UI answers fails fast", async () => {
    const ctx = tempCtx({ config: { uiPort: 3292, port: 3293 } });
    const l = launcher(ctx, { exitEarly: true });
    const started = Date.now();
    const error = await launchCommand(ctx, parseArgs([]), l.deps).catch((e) => e);
    expect(error.code).toBe("launch_failed");
    expect(error.message).toContain("code 3");
    expect(Date.now() - started).toBeLessThan(1500);
    expect(l.opened).toEqual([]);
  });

  test("supervisor command passes --port and runs without conhost off Windows", () => {
    const ctx = tempCtx();
    expect(supervisorCommand({ ...ctx, isolated: false }, ["/bin/bun", "/src/cli.ts"], parseArgs(["--port", "3301"]), "linux")).toEqual(["/bin/bun", "/src/cli.ts", "serve", "--tray", "--port", "3301"]);
  });
});

function conflictServer(opts: { answersAsGbrain: boolean }) {
  const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
  const spawned: string[][] = [];
  const killed: number[] = [];
  let probes = 0;
  const proc: ProcessOps = { isAlive: () => false, commandLine: async () => null, killTree: async (pid) => void killed.push(pid) };
  const spawn: SpawnFn = (cmd) => {
    spawned.push(cmd);
    return { pid: 1, exited: new Promise(() => {}) };
  };
  const server = new GbrainServer(ctx, {
    proc,
    spawn,
    health: async () => {
      probes++;
      return opts.answersAsGbrain ? { ok: true, version: "0.60.other", answered: true } : { ok: false, version: null, answered: false };
    },
    portInUse: async () => true,
    freePort: async (start, avoid) => (avoid.includes(start) ? start + 1 : start),
    // These cases cover the conflict report itself, as when no move is possible.
    relocate: async () => null,
    locate: () => ({ bun: "bun", cli: "cli.ts" }),
    apiKey: async () => null,
    timing: { backoffBaseMs: 5, backoffMaxMs: 10, portRecheckMs: 20 },
  });
  return { server, spawned, killed, probes: () => probes };
}

describe("gbrain port held by another program", () => {
  test("a non-HTTP holder is a conflict: no spawn, no kill, no retry loop, a free port suggested", async () => {
    const h = conflictServer({ answersAsGbrain: false });
    await h.server.start();
    const snapshot = h.server.snapshot();
    expect(snapshot.state).toBe("failed");
    expect(snapshot.conflict).toMatchObject({ port: 3293, holder: "other", suggestedPort: 3294, fix: "gbrain-dock config --set port=3294 --apply" });
    expect(snapshot.lastError).toContain("already in use by another program");
    const probesAfterStart = h.probes();
    await Bun.sleep(100);
    expect(h.probes()).toBe(probesAfterStart);
    expect(h.spawned).toEqual([]);
    expect(h.killed).toEqual([]);
    await h.server.stop();
    expect(h.server.snapshot().conflict).toBeNull();
  });

  test("another gbrain on the port is named as such and surfaced in the tray and the dashboard", async () => {
    const h = conflictServer({ answersAsGbrain: true });
    await h.server.start();
    const conflict = h.server.snapshot().conflict!;
    expect(conflict.holder).toBe("gbrain");
    expect(h.server.snapshot().lastError).toContain("another gbrain server (0.60.other) that gbrain-dock did not start");
    const tray = trayState({ server: h.server });
    expect(tray.health).toBe("error");
    expect(tray.tooltip).toContain("port 3293 in use");
    expect(tray.tooltip!.length).toBeLessThanOrEqual(63);
    const alert = portConflictAlert(conflict)!;
    expect(alert.title).toContain("3293");
    expect(alert.command).toBe("gbrain-dock config --set port=3294 --apply");
    expect(portConflictAlert(null)).toBeNull();
    expect(h.spawned).toEqual([]);
    expect(h.killed).toEqual([]);
    await h.server.stop();
  });

  test("a taken UI port with no free port stops the supervisor before it touches any server", async () => {
    const ctx = tempCtx({ config: { port: 3293, uiPort: 3292 } });
    const killed: number[] = [];
    const error = await startSupervisor(ctx, {
      uiPortInUse: async () => true,
      freePort: async () => null,
      server: { proc: { isAlive: () => true, commandLine: async () => "serve --http --port 3293", killTree: async (pid) => void killed.push(pid) } },
      ui: null,
    }).catch((e) => e);
    expect(error.code).toBe("ui_port_in_use");
    expect(error.hint).toBe("gbrain-dock config --set uiPort=<free port> --apply, then start gbrain-dock again");
    expect(killed).toEqual([]);
    expect(ctx.config.uiPort).toBe(3292);
  });
});

describe("port probes", () => {
  test("a listening socket is in use and skipped when looking for a free port", async () => {
    const listener: Server = createServer();
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    const port = (listener.address() as { port: number }).port;
    try {
      expect(await isPortInUse(port)).toBe(true);
      const free = await findFreePort(port, []);
      expect(free).not.toBe(port);
      expect(free).not.toBeNull();
    } finally {
      listener.close();
    }
  });
});
