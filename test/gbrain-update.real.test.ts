// One real gbrain update run against GitHub, opt-in: GBRAIN_DOCK_GBRAIN_UPDATE_REAL=1 bun test test/gbrain-update.real.test.ts
// Everything lives under GBRAIN_DOCK_GBRAIN_UPDATE_ROOT, default <tmp>/gbrain-dock-gbrain-update (BUN_INSTALL and GBRAIN_HOME both inside it), on ports 3251/3252:
// install an older gbrain tag, set up a tiny brain, update to stable, roll back by hand, then force a failed
// verification and check the rollback restores the older version. The supervisor runs in this process.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.ts";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER, type CommandResult } from "../src/core/contract.ts";
import { BUN_ADD_ARGS, readInstalledGbrain, type GbrainUpdateState } from "../src/core/gbrain-update.ts";
import { getSecret } from "../src/core/secrets.ts";
import { probeHealth } from "../src/serve/probes.ts";
import { realProcessOps } from "../src/serve/proc.ts";
import { readServerPid } from "../src/serve/runtime.ts";
import { startSupervisor, type Supervisor } from "../src/serve/supervisor.ts";

const ROOT = process.env.GBRAIN_DOCK_GBRAIN_UPDATE_ROOT ?? join(tmpdir(), "gbrain-dock-gbrain-update");
/** A fresh home per run: gbrain's socket files from an earlier run can block deleting the old one on Windows. */
const HOME = join(ROOT, `h${Date.now().toString(36).slice(-5)}`);
const BUN_INSTALL = join(HOME, ".bun");
const OLD_TAG = process.env.GBRAIN_DOCK_GBRAIN_OLD_TAG ?? "v0.60.743.0";
const PORT = 3251;
const UI_PORT = 3252;
const MINUTES = 60_000;

const isEnabled = process.env.GBRAIN_DOCK_GBRAIN_UPDATE_REAL === "1";
const timings: Record<string, number> = {};
const log = (line: string) => console.log(`[real] ${line}`);

async function timed<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    return await fn();
  } finally {
    timings[name] = Math.round((Date.now() - started) / 100) / 10;
    log(`${name}: ${timings[name]}s`);
  }
}

describe.skipIf(!isEnabled)("real gbrain update in an isolated home", () => {
  let ctx: Ctx;
  let sup: Supervisor | null = null;
  let forceFail = false;
  const pids = new Set<number>();

  const api = async <T>(method: string, path: string, body?: unknown): Promise<CommandResult<T>> => {
    const res = await fetch(`http://127.0.0.1:${UI_PORT}${ENGINE_API_PREFIX}${path}`, {
      method,
      headers: { [ENGINE_TOKEN_HEADER]: sup!.token, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await res.json()) as CommandResult<T>;
  };
  const waitIdle = async (): Promise<GbrainUpdateState> => {
    const deadline = Date.now() + 40 * MINUTES;
    for (;;) {
      const state = (await api<GbrainUpdateState>("GET", "/gbrain/update")).data!;
      if (!state.inProgress) return state;
      if (Date.now() > deadline) throw new Error("update did not finish");
      await Bun.sleep(2000);
    }
  };
  const mcp = async (method: string, params: unknown) => {
    const token = (await getSecret(ctx, "mcp-token"))!;
    const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return JSON.parse(line ? line.slice(5) : text) as { result?: { content?: { text: string }[]; isError?: boolean } };
  };
  const notePid = () => {
    const pid = readServerPid(ctx)?.pid;
    if (pid) pids.add(pid);
  };

  afterAll(async () => {
    if (sup) await sup.stop("real run finished");
    for (const pid of pids) if (realProcessOps.isAlive(pid)) await realProcessOps.killTree(pid);
    log(`timings ${JSON.stringify(timings)}`);
    log(`server pids seen ${[...pids].join(",")}; alive after stop: ${[...pids].filter((p) => realProcessOps.isAlive(p)).join(",") || "none"}`);
  }, 5 * MINUTES);

  test("prepare: old gbrain, config, setup", async () => {
    mkdirSync(join(HOME, ".gbrain-dock"), { recursive: true });
    process.env.BUN_INSTALL = BUN_INSTALL;
    // Closed networks: set BUN_CONFIG_REGISTRY to your npm mirror before running this test.
    writeFileSync(join(HOME, ".gbrain-dock", "config.json"), JSON.stringify({ port: PORT, uiPort: UI_PORT, ollama: { url: "http://127.0.0.1:9" }, paths: { bun: process.execPath } }, null, 2));
    writeFileSync(join(HOME, "key.txt"), "sk-gbrain-dock-real-update-dummy-0123456789abcdef\n");
    await timed("install old gbrain", async () => {
      const child = Bun.spawn([process.execPath, ...BUN_ADD_ARGS, `github:garrytan/gbrain#${OLD_TAG}`], {
        env: { ...process.env, BUN_INSTALL, HOME, USERPROFILE: HOME },
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
      });
      const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
      const code = await child.exited;
      if (code !== 0) throw new Error(`bun add exited ${code}: ${err || out}`);
    });
    ctx = makeCtx({ home: HOME });
    const installed = readInstalledGbrain(ctx);
    log(`old installed: ${JSON.stringify(installed)}`);
    expect(installed?.version).toBe(OLD_TAG.replace(/^v/, ""));
    const setup = await timed("gbrain-dock setup", async () => (await run(["setup", "--api-key-file", join(HOME, "key.txt"), "--apply", "--home", HOME])).result);
    log(`setup: ${setup.code} ${JSON.stringify((setup.data as { steps?: { id: string; outcome?: string }[] })?.steps?.map((s) => `${s.id}=${s.outcome}`))}`);
    expect(setup.ok).toBe(true);
  }, 30 * MINUTES);

  test("serve, seed a page, check, update to stable", async () => {
    sup = await startSupervisor(ctx, { scheduleTickMs: 0, ui: null, gbrainUpdate: { tickMs: 0, extraVerify: async () => { if (forceFail) throw new Error("forced verification failure (test)"); } } });
    await timed("first server start", () => sup!.server.waitHealthy(3 * MINUTES));
    notePid();
    const put = await mcp("tools/call", { name: "put_page", arguments: { slug: "notes/update-canary", content: "# Update canary\n\npgb gbrain update canary page.\n" } });
    log(`put_page: ${JSON.stringify(put.result?.content?.[0]?.text ?? put).slice(0, 200)}`);
    const check = await timed("check", () => api<GbrainUpdateState>("POST", "/gbrain/update/check"));
    log(`check: current ${JSON.stringify(check.data?.current)} latest ${JSON.stringify(check.data?.latest)} available ${check.data?.updateAvailable}`);
    expect(check.data?.updateAvailable).toBe(true);
    const started = await api<GbrainUpdateState>("POST", "/gbrain/update/apply");
    expect(started.code).toBe("started");
    const state = await timed("update to stable", waitIdle);
    notePid();
    log(`update result: ${JSON.stringify(state.lastResult)}`);
    expect(state.lastResult?.state).toBe("updated");
    expect(state.current?.version).toBe(check.data!.latest!.version!);
    const health = await probeHealth(PORT);
    log(`health after update: ${JSON.stringify(health)}`);
    expect(health.ok).toBe(true);
    const page = await mcp("tools/call", { name: "get_page", arguments: { slug: "notes/update-canary" } });
    expect(page.result?.isError).not.toBe(true);
  }, 45 * MINUTES);

  test("manual rollback returns to the old tag", async () => {
    const started = await api<GbrainUpdateState>("POST", "/gbrain/update/rollback");
    expect(started.code).toBe("started");
    const state = await timed("manual rollback", waitIdle);
    notePid();
    log(`rollback result: ${JSON.stringify(state.lastResult)}`);
    expect(state.lastResult?.state).toBe("rollback_done");
    expect(state.current?.version).toBe(OLD_TAG.replace(/^v/, ""));
    expect(state.autoHold).not.toBeNull();
  }, 45 * MINUTES);

  test("a forced verification failure rolls back to the old tag", async () => {
    forceFail = true;
    const started = await api<GbrainUpdateState>("POST", "/gbrain/update/apply");
    expect(started.code).toBe("started");
    const state = await timed("update with forced failure", waitIdle);
    notePid();
    log(`failed update result: ${JSON.stringify(state.lastResult)}`);
    expect(state.lastResult?.state).toBe("rolled_back");
    expect(state.lastResult?.error).toContain("forced verification failure");
    expect(state.current?.version).toBe(OLD_TAG.replace(/^v/, ""));
    const health = await probeHealth(PORT);
    log(`health after rollback: ${JSON.stringify(health)}`);
    expect(health.ok).toBe(true);
    const page = await mcp("tools/call", { name: "get_page", arguments: { slug: "notes/update-canary" } });
    expect(page.result?.isError).not.toBe(true);
    log(`backups kept: ${JSON.stringify(state.rollbackTo)}`);
  }, 45 * MINUTES);
});
