import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { autostartValue, readAutostartChoice, setAutostart, RUN_KEY, RUN_VALUE, type RegRunner } from "../src/core/autostart.ts";
import type { Ctx } from "../src/core/context.ts";
import { autostartCommand } from "../src/commands/autostart.ts";
import { serveCommand, trayState } from "../src/commands/serve.ts";
import { run } from "../src/cli.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { probeHealth } from "../src/serve/probes.ts";
import { supervisorPath } from "../src/serve/runtime.ts";
import type { ChildHandle, SpawnFn } from "../src/serve/server.ts";
import { parseTrayLine, type TrayAction, type TrayOptions, type TrayState } from "../src/ui/tray.ts";
import { tempCtx } from "./engine-helpers.ts";

const args = (positionals: string[] = [], flags: Record<string, string | boolean> = {}) => ({ command: "x", positionals, flags });

/** A ctx that behaves like a real (non --home) run but keeps every path in a temp folder. */
function realLikeCtx(apply = false): Ctx {
  return { ...tempCtx({ apply }), isolated: false };
}

/** reg.exe stub holding one Run value in memory. */
function fakeReg(initial: string | null = null): RegRunner & { calls: string[][]; value: string | null } {
  const reg = (async (a: string[]) => {
    reg.calls.push(a);
    if (a[0] === "query") return reg.value === null ? { code: 1, stdout: "" } : { code: 0, stdout: `\r\n${RUN_KEY}\r\n    ${RUN_VALUE}    REG_SZ    ${reg.value}\r\n\r\n` };
    if (a[0] === "add") reg.value = a[a.indexOf("/d") + 1];
    if (a[0] === "delete") reg.value = null;
    return { code: 0, stdout: "" };
  }) as RegRunner & { calls: string[][]; value: string | null };
  reg.calls = [];
  reg.value = initial;
  return reg;
}

describe("autostart value", () => {
  test.skipIf(process.platform !== "win32")("runs the installed gbrain-dock.exe with serve --tray behind a windowless console host", () => {
    const v = autostartValue({ installDir: "C:\\Users\\u\\AppData\\Local\\gbrain-dock", env: { SystemRoot: "C:\\Windows" } });
    expect(v).toBe('"C:\\Windows\\System32\\conhost.exe" --headless "C:\\Users\\u\\AppData\\Local\\gbrain-dock\\gbrain-dock.exe" serve --tray');
  });
});

describe("gbrain-dock autostart", () => {
  test("isolated runs never call reg.exe and refuse --apply", async () => {
    const ctx = tempCtx();
    const reg = fakeReg();
    const status = await autostartCommand(ctx, args(["status"]), { reg });
    expect(status.code).toBe("disabled");
    expect((status.data as { registryRead: boolean }).registryRead).toBe(false);
    const plan = await autostartCommand(ctx, args(["on"]), { reg, exeExists: () => true });
    expect(plan.code).toBe("plan");
    expect(plan.next).toBe("gbrain-dock autostart on --apply");
    await expect(autostartCommand({ ...ctx, apply: true }, args(["on"]), { reg, exeExists: () => true })).rejects.toThrow("isolated");
    await expect(autostartCommand({ ...ctx, apply: true }, args(["off"]), { reg })).rejects.toThrow("isolated");
    expect(reg.calls).toEqual([]);
  });

  test("on/off plan, apply and status against a stub registry", async () => {
    const reg = fakeReg();
    const ctx = realLikeCtx();
    const desired = autostartValue(ctx);

    expect((await autostartCommand(ctx, args([]), { reg })).code).toBe("disabled");
    const plan = await autostartCommand(ctx, args(["on"]), { reg, exeExists: () => true });
    expect(plan.code).toBe("plan");
    expect(reg.value).toBeNull();

    const applied = await autostartCommand({ ...ctx, apply: true }, args(["on"]), { reg, exeExists: () => true });
    expect(applied.code).toBe("applied");
    expect(reg.value).toBe(desired);
    expect(reg.calls.at(-1)).toEqual(["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", desired, "/f"]);
    expect((await autostartCommand(ctx, args(["status"]), { reg })).code).toBe("enabled");
    expect((await autostartCommand({ ...ctx, apply: true }, args(["on"]), { reg, exeExists: () => true })).code).toBe("up_to_date");

    const off = await autostartCommand({ ...ctx, apply: true }, args(["off"]), { reg });
    expect(off.code).toBe("applied");
    expect(reg.value).toBeNull();
  });

  test("an older Run value is reported as different and replaced by on", async () => {
    const ctx = realLikeCtx();
    const reg = fakeReg(`"${ctx.installDir}\\gbrain-dock.exe" serve`);
    const status = await autostartCommand(ctx, args(["status"]), { reg });
    expect(status.code).toBe("different");
    expect(status.next).toBe("gbrain-dock autostart on --apply");
    await autostartCommand({ ...ctx, apply: true }, args(["on"]), { reg, exeExists: () => true });
    expect(reg.value).toBe(autostartValue(ctx));
  });

  test("on --apply needs the installed gbrain-dock.exe; bad actions are rejected", async () => {
    const reg = fakeReg();
    await expect(autostartCommand(realLikeCtx(true), args(["on"]), { reg, exeExists: () => false })).rejects.toThrow("not found");
    expect(reg.calls.filter((c) => c[0] !== "query")).toEqual([]);
    await expect(autostartCommand(tempCtx(), args(["maybe"]))).rejects.toThrow("unknown autostart action");
  });

  test("the CLI lists and dispatches the command", async () => {
    const home = tempCtx().home;
    const help = await run(["help"]);
    expect(Object.keys((help.result.data as { commands: Record<string, string> }).commands)).toContain("autostart");
    const r = await run(["autostart", "on", "--apply", "--home", home]);
    expect(r.result.ok).toBe(false);
    expect((r.result as { error?: { code: string } }).error?.code).toBe("isolated_registry");
  });
});

describe("tray protocol", () => {
  test("only known actions are accepted from the helper", () => {
    expect(parseTrayLine('{"action":"open_ui"}')).toBe("open_ui");
    expect(parseTrayLine('{"action":"restart"}')).toBe("restart");
    expect(parseTrayLine('{"action":"quit"}')).toBe("quit");
    expect(parseTrayLine('{"action":"stop"}')).toBeNull();
    expect(parseTrayLine("not json")).toBeNull();
  });
});

async function freePort(): Promise<number> {
  for (let p = 3292; p <= 3299; p++) {
    try {
      const s = Bun.serve({ hostname: "127.0.0.1", port: p, fetch: () => new Response("") });
      s.stop(true);
      if (!(await probeHealth(p, { timeoutMs: 300 })).answered) return p;
    } catch {
      // in use
    }
  }
  throw new Error("no free port in 3292-3299");
}

/** Fake gbrain server process plus a fake tray that records what serve does with it. */
async function trayHarness() {
  const uiPort = await freePort();
  const ctx = tempCtx({ config: { port: 3298 === uiPort ? 3299 : 3298, uiPort } });
  // tempCtx is an isolated (--home) run, which hides the tray unless GBRAIN_DOCK_HEADLESS=0.
  ctx.env = { ...ctx.env, GBRAIN_DOCK_HEADLESS: "0" };
  const alive = new Set<number>();
  const spawned: string[][] = [];
  let nextPid = 5000;
  let healthy = false;
  const exits = new Map<number, (n: number) => void>();
  const proc: ProcessOps = {
    // The supervisor runs in this test process, so serve --stop must see it as alive.
    isAlive: (pid) => pid === process.pid || alive.has(pid),
    commandLine: async () => null,
    killTree: async (pid) => {
      alive.delete(pid);
      healthy = false;
      exits.get(pid)?.(1);
    },
  };
  const spawn: SpawnFn = (cmd) => {
    spawned.push(cmd);
    const pid = nextPid++;
    alive.add(pid);
    const exited = new Promise<number>((r) => exits.set(pid, r));
    setTimeout(() => (healthy = alive.has(pid)), 20);
    return { pid, exited } as ChildHandle;
  };

  const tray = {
    opts: null as TrayOptions | null,
    updates: [] as TrayState[],
    stopped: false,
    opened: [] as string[],
    act: async (a: TrayAction) => tray.opts!.onAction(a),
  };
  let exitTray!: () => void;
  const trayExited = new Promise<void>((r) => (exitTray = r));
  const deps = {
    server: {
      proc,
      spawn,
      health: async () => (healthy ? { ok: true, version: "0.60.test", answered: true } : { ok: false, version: null, answered: false }),
      locate: () => ({ bun: "C:/bun/bun.exe", cli: "C:/g/src/cli.ts" }),
      apiKey: async () => null,
      timing: { startTimeoutMs: 2000, healthIntervalMs: 30, failThreshold: 2, backoffBaseMs: 20, backoffMaxMs: 80, stableMs: 10_000 },
    },
    ui: null,
    stopPollMs: 50,
    trayRefreshMs: 20,
    openUrl: (u: string) => tray.opened.push(u),
    tray: (o: TrayOptions) => {
      tray.opts = o;
      return {
        update: (s: TrayState) => tray.updates.push(s),
        stop: () => {
          tray.stopped = true;
          exitTray();
        },
        exited: trayExited,
      };
    },
  };
  return { ctx, uiPort, deps, tray, spawned };
}

async function until(what: string, fn: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}

describe("gbrain-dock serve --tray", () => {
  test("tray state follows the server state", () => {
    const snap = (state: string) => ({ server: { snapshot: () => ({ state }) } }) as unknown as Parameters<typeof trayState>[0];
    expect(trayState(snap("running")).health).toBe("running");
    expect(trayState(snap("starting")).health).toBe("degraded");
    expect(trayState(snap("failed")).health).toBe("error");
    expect(trayState(snap("stopped")).tooltip!.length).toBeLessThanOrEqual(63);
  });

  test("open, restart and quit from the tray; quit stops serve and removes the icon", async () => {
    const h = await trayHarness();
    const done = serveCommand(h.ctx, args([], { tray: true }), h.deps);
    await until("tray", () => h.tray.opts !== null);
    await until("running icon", () => h.tray.updates.some((u) => u.health === "running"));

    await h.tray.act("open_ui");
    expect(h.tray.opened).toEqual([`http://127.0.0.1:${h.uiPort}/`]);

    await h.tray.act("restart");
    await until("second server", () => h.spawned.length === 2);

    await h.tray.act("quit");
    const r = await done;
    expect(r.code).toBe("stopped");
    expect((r.data as { tray: boolean }).tray).toBe(true);
    expect(h.tray.stopped).toBe(true);
    expect(existsSync(supervisorPath(h.ctx))).toBe(false);
  });

  test("an isolated run and GBRAIN_DOCK_HEADLESS=1 start no tray icon; serve still runs and stops", async () => {
    for (const env of [{}, { GBRAIN_DOCK_HEADLESS: "1" }]) {
      const h = await trayHarness();
      const ctx = { ...h.ctx, env: { ...h.ctx.env, GBRAIN_DOCK_HEADLESS: undefined, ...env }, isolated: !("GBRAIN_DOCK_HEADLESS" in env) };
      const done = serveCommand(ctx, args([], { tray: true }), h.deps);
      await until("supervisor record", () => existsSync(supervisorPath(ctx)));
      await Bun.sleep(60);
      expect(h.tray.opts).toBeNull();
      expect((await serveCommand(ctx, args([], { stop: true }), { server: h.deps.server })).code).toBe("stopped");
      expect((await done).code).toBe("stopped");
    }
  });

  test("gbrain-dock serve --stop also removes the tray", async () => {
    const h = await trayHarness();
    const done = serveCommand(h.ctx, args([], { tray: true }), h.deps);
    await until("tray", () => h.tray.opts !== null);
    await until("supervisor record", () => existsSync(supervisorPath(h.ctx)));
    const stop = await serveCommand(h.ctx, args([], { stop: true }), { server: h.deps.server });
    expect(stop.code).toBe("stopped");
    expect((await done).code).toBe("stopped");
    expect(h.tray.stopped).toBe(true);
  });

  test("the tray's sign-in item toggles the Run value and records the choice", async () => {
    const h = await trayHarness();
    const ctx = { ...h.ctx, isolated: false };
    const reg = fakeReg(autostartValue(ctx));
    const done = serveCommand(ctx, args([], { tray: true }), { ...h.deps, reg });
    await until("tray", () => h.tray.opts !== null);
    expect(h.tray.opts!.initialAutostart).toBe(true);
    await h.tray.act("toggle_autostart");
    expect(reg.value).toBeNull();
    expect(readAutostartChoice(ctx)).toMatchObject({ enabled: false, by: "user" });
    expect(h.tray.updates.at(-1)?.autostart).toBe(false);
    await h.tray.act("toggle_autostart");
    expect(reg.value).toBe(autostartValue(ctx));
    expect(parseTrayLine('{"action":"toggle_autostart"}')).toBe("toggle_autostart");
    // A change made elsewhere (web UI, gbrain-dock autostart) reaches the tray check mark on the next refresh.
    await setAutostart(ctx, false, reg);
    await until("tray mark follows the recorded choice", () => h.tray.updates.at(-1)?.autostart === false);
    await h.tray.act("quit");
    await done;
  });

  test("without --tray no tray is created", async () => {
    const h = await trayHarness();
    const r = await serveCommand(h.ctx, args([], { once: true }), { ...h.deps, onceTimeoutMs: 2000 });
    expect(r.code).toBe("healthy");
    expect(h.tray.opts).toBeNull();
  });
});
