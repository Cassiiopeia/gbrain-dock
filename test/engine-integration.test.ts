// End-to-end run of setup and serve against the real gbrain installed in bun's global folder.
// Everything happens in a temp home (GBRAIN_HOME = that home) on free ports in 3190-3199.
// Ollama is not used: gbrain-dock's ollama.url points at a closed port and gbrain init runs with --skip-embed-check,
// so no embedding is requested. Skipped when the global gbrain is not installed.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../src/cli.ts";
import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER, type CommandResult, type EngineStatus, type QueueJob, type QueueSnapshot } from "../src/core/contract.ts";
import { gbrainEnv, makeCtx, type Ctx } from "../src/core/context.ts";
import { getSecret, secretPath } from "../src/core/secrets.ts";
import { probeHealth } from "../src/serve/probes.ts";
import { isGbrainHttpServer, realProcessOps } from "../src/serve/proc.ts";
import { readServerPid, readSupervisor, readUiToken, serverLogPath, writeServerPid } from "../src/serve/runtime.ts";
import { killOnProcessEnd, processesLeftIn, sweepScratchSupervisors } from "./integration-leftovers.ts";

const REPO = resolve(import.meta.dir, "..");
const GBRAIN_CLI = [
  process.env.BUN_INSTALL ? join(process.env.BUN_INSTALL, "install", "global", "node_modules", "gbrain", "src", "cli.ts") : null,
  join(homedir(), ".bun", "install", "global", "node_modules", "gbrain", "src", "cli.ts"),
].find((p): p is string => !!p && existsSync(p));

const DUMMY_KEY = "sk-gbrain-dock-integration-dummy-0123456789abcdef";
const STEP_TIMEOUT = 180_000;

async function portFree(port: number): Promise<boolean> {
  try {
    const s = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("") });
    s.stop(true);
    return true;
  } catch {
    return false;
  }
}

async function pickPorts(n: number): Promise<number[]> {
  const out: number[] = [];
  for (let p = 3190; p <= 3199 && out.length < n; p++) {
    if (p === 3131 || p === 3132) continue;
    if ((await portFree(p)) && !(await probeHealth(p, { timeoutMs: 500 })).answered) out.push(p);
  }
  if (out.length < n) throw new Error(`need ${n} free ports in 3190-3199, found ${out.join(",")}`);
  return out;
}

async function waitFor<T>(what: string, fn: () => Promise<T | null | false>, timeoutMs = 90_000, everyMs = 200): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v as T;
    await Bun.sleep(everyMs);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function powershellJson<T>(script: string): Promise<T[]> {
  const proc = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], { stdin: "ignore", stdout: "pipe", stderr: "ignore", windowsHide: true });
  const out = (await new Response(proc.stdout).text()).trim();
  await proc.exited;
  if (!out) return [];
  const v = JSON.parse(out) as T | T[];
  return Array.isArray(v) ? v : [v];
}

/** Pids listening on any of the ports (Get-NetTCPConnection); empty off Windows. */
async function listeners(ports: number[]): Promise<number[]> {
  if (process.platform !== "win32") return [];
  const rows = await powershellJson<{ OwningProcess: number }>(
    `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { @(${ports.join(",")}) -contains $_.LocalPort } | Select-Object OwningProcess | ConvertTo-Json -Compress`,
  );
  return rows.map((r) => r.OwningProcess);
}

/** Every live descendant of a process (Win32_Process parent links); empty off Windows. */
async function descendants(root: number): Promise<number[]> {
  if (process.platform !== "win32") return [];
  const rows = await powershellJson<{ ProcessId: number; ParentProcessId: number }>(
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress",
  );
  const out: number[] = [];
  const walk = (pid: number) => {
    for (const r of rows) if (r.ParentProcessId === pid && r.ProcessId !== pid && !out.includes(r.ProcessId)) {
      out.push(r.ProcessId);
      walk(r.ProcessId);
    }
  };
  walk(root);
  return out;
}

// One integration run per machine at a time: parallel `bun test` runs would race for the same ports.
const LOCK = join(tmpdir(), "gbrain-dock-integration.lock");
const LOCK_WAIT = 600_000;

async function acquireLock(): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT;
  for (;;) {
    try {
      writeFileSync(LOCK, String(process.pid), { flag: "wx" });
      return;
    } catch {
      let holder = NaN;
      try {
        holder = Number(readFileSync(LOCK, "utf8").trim());
      } catch {
        continue;
      }
      if (Number.isInteger(holder) && holder > 0 && !realProcessOps.isAlive(holder)) {
        rmSync(LOCK, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error(`another integration run (pid ${holder}) holds ${LOCK}`);
      await Bun.sleep(1000);
    }
  }
}

function releaseLock(): void {
  try {
    if (readFileSync(LOCK, "utf8").trim() === String(process.pid)) rmSync(LOCK, { force: true });
  } catch {
    // not held
  }
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

describe.skipIf(!GBRAIN_CLI)("integration: setup + serve with the real gbrain", () => {
  let home = "";
  let port = 0;
  let uiPort = 0;
  let ctx: Ctx;
  /** Every CommandResult, engine API answer and serve stdout seen; scanned for secrets at the end. */
  const transcripts: string[] = [];
  let serveChild: ReturnType<typeof Bun.spawn> | null = null;
  let serveOut: Promise<string> = Promise.resolve("");
  let orphan: ReturnType<typeof Bun.spawn> | null = null;
  const seenTokens: string[] = [];

  const freshCtx = () => makeCtx({ home });
  const cli = async (...argv: string[]): Promise<CommandResult> => {
    const { result } = await run([...argv, "--home", home]);
    transcripts.push(JSON.stringify(result));
    return result;
  };
  const api = async <T = unknown>(method: string, path: string, token = readUiToken(freshCtx())): Promise<{ status: number; body: CommandResult<T> & { data: T } }> => {
    const res = await fetch(`http://127.0.0.1:${uiPort}${ENGINE_API_PREFIX}${path}`, { method, headers: token ? { [ENGINE_TOKEN_HEADER]: token } : {} });
    const text = await res.text();
    transcripts.push(text);
    return { status: res.status, body: JSON.parse(text) as CommandResult<T> & { data: T } };
  };
  const mcp = async (token: string, method: string, id: number, params: unknown = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const text = await res.text();
    const dataLine = text.split("\n").find((l) => l.startsWith("data:"));
    const payload = dataLine ? dataLine.slice(5) : text;
    let body: { result?: Record<string, unknown>; error?: unknown } | null = null;
    try {
      body = JSON.parse(payload);
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
  const startServe = () => {
    serveChild = Bun.spawn([process.execPath, join(REPO, "src", "cli.ts"), "serve", "--home", home], { cwd: REPO, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
    const child = serveChild;
    serveOut = Promise.all([new Response(child.stdout as ReadableStream).text(), new Response(child.stderr as ReadableStream).text()]).then(([o, e]) => {
      transcripts.push(o, e);
      return o;
    });
  };
  const healthyServer = () =>
    waitFor("gbrain /health and the engine API", async () => {
      if (!(await probeHealth(port, { timeoutMs: 1000 })).ok) return null;
      const token = readUiToken(freshCtx());
      if (!token) return null;
      try {
        const r = await api<EngineStatus>("GET", "/status", token);
        return r.body.ok && r.body.data.server.state === "running" ? r.body.data : null;
      } catch {
        return null;
      }
    });

  /** Pids this run started or recorded: its serve child, the supervisor and the gbrain server it manages. */
  const runPids = () => [serveChild?.pid, orphan?.pid, home ? readSupervisor(freshCtx())?.pid : null, home ? readServerPid(freshCtx())?.pid : null];

  beforeAll(async () => {
    await acquireLock();
    // A run that was killed left its supervisor behind: end it now, then make sure this run cleans up even when it is interrupted
    await sweepScratchSupervisors();
    killOnProcessEnd(runPids);
    [port, uiPort] = await pickPorts(2);
    // A short base path: gbrain's IPC socket path under <home>/.gbrain/run must stay under 107 bytes.
    // realpath: macOS /var is a symlink and gbrain refuses a content root below one.
    home = realpathSync(mkdtempSync(join(tmpdir(), "gbdi-")));
    mkdirSync(join(home, ".gbrain-dock"), { recursive: true });
    writeFileSync(
      join(home, ".gbrain-dock", "config.json"),
      JSON.stringify({ port, uiPort, ai: { provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "test-model", chatModel: "openai:test-model", expansionModel: "openai:test-model" }, ollama: { url: "http://127.0.0.1:9" }, paths: { bun: process.execPath, gbrainCli: GBRAIN_CLI } }, null, 2),
    );
    // A gbrain-dock-managed gbrain: another gbrain server the PC runs for its own brain must not hold this one back
    writeFileSync(join(home, ".gbrain-dock", "gbrain-installed-by-dock.json"), JSON.stringify({ installedAt: "2026-12-01T00:00:00.000Z", source: "dock-install" }));
    writeFileSync(join(home, "key.txt"), DUMMY_KEY + "\n");
    ctx = freshCtx();
    expect(ctx.gbrainHome).toBe(home);
    expect(gbrainEnv(ctx).GBRAIN_HOME).toBe(home);
  }, LOCK_WAIT + 30_000);

  afterAll(async () => {
    if (!home) return releaseLock();
    try {
      const sup = readSupervisor(freshCtx());
      if (sup && realProcessOps.isAlive(sup.pid)) await run(["serve", "--stop", "--home", home]);
    } catch {
      // fall through to the hard kill below
    }
    for (const pid of runPids()) if (pid && realProcessOps.isAlive(pid)) await realProcessOps.killTree(pid);
    // Nothing of this run may stay alive (also when a test failed or timed out): end what is left, then fail loudly
    await Bun.sleep(500);
    const left = await processesLeftIn(home, runPids());
    for (const pid of left) await realProcessOps.killTree(pid);
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(home, { recursive: true, force: true });
        break;
      } catch {
        await Bun.sleep(250);
      }
    }
    releaseLock();
    expect(left).toEqual([]);
  }, 180_000);

  test(
    "setup --apply initializes the brain, merges the AI settings and stores an MCP token",
    async () => {
      const r = await cli("setup", "--api-key-file", join(home, "key.txt"), "--apply");
      expect(r.ok).toBe(true);
      expect(r.code).toBe("applied");
      const steps = (r.data as { steps: { id: string; outcome?: string }[] }).steps;
      const outcome = (id: string) => steps.find((s) => s.id === id)?.outcome;
      expect(outcome("api-key")).toBe("done");
      expect(outcome("brain-init")).toBe("done");
      expect(outcome("ai-config")).toBe("done");
      expect(outcome("mcp-token")).toBe("done");

      const brainCfg = JSON.parse(readFileSync(join(home, ".gbrain", "config.json"), "utf8"));
      expect(brainCfg.engine).toBe("pglite");
      expect(brainCfg.embedding_model).toBe(ctx.config.ai.embeddingModel);
      expect(brainCfg.embedding_dimensions).toBe(ctx.config.ai.embeddingDimensions);
      expect(brainCfg.chat_model).toBe(ctx.config.ai.chatModel);
      expect(brainCfg.expansion_model).toBe(ctx.config.ai.expansionModel);
      expect(brainCfg.provider_base_urls.openai).toBe(ctx.config.ai.baseUrl);

      const token = await getSecret(ctx, "mcp-token");
      expect(token).toMatch(/^[A-Za-z0-9._~+\/=-]{20,}$/);
      seenTokens.push(token!);
      expect(await getSecret(ctx, "api-key")).toBe(DUMMY_KEY);
      if (process.platform === "win32") expect(readFileSync(secretPath(ctx, "mcp-token"), "utf8")).not.toContain(token!);
    },
    STEP_TIMEOUT,
  );

  test(
    "serve starts one gbrain server; /health and the engine API answer",
    async () => {
      startServe();
      const status = await healthyServer();
      expect(status.server.port).toBe(port);
      expect(status.apiKey.stored).toBe(true);
      expect(status.ollama.reachable).toBe(false);

      const sup = readSupervisor(freshCtx())!;
      expect(sup.pid).toBe(serveChild!.pid);
      expect(sup.uiPort).toBe(uiPort);
      const srv = readServerPid(freshCtx())!;
      expect(srv.pid).toBe(status.server.pid!);
      expect(realProcessOps.isAlive(srv.pid)).toBe(true);
      // The real command-line lookup (Get-CimInstance on Windows) identifies our server.
      expect(isGbrainHttpServer(await realProcessOps.commandLine(srv.pid), port)).toBe(true);
      expect(isGbrainHttpServer(await realProcessOps.commandLine(sup.pid), port)).toBe(false);

      const denied = await api("GET", "/status", "wrong-token");
      expect(denied.status).toBe(401);
      const second = await cli("serve");
      expect(second.ok).toBe(false);
      expect(second.code).toBe("already_running");
    },
    STEP_TIMEOUT,
  );

  test(
    "the stored bearer token works against /mcp (what harness entries send)",
    async () => {
      const token = (await getSecret(ctx, "mcp-token"))!;
      const init = await mcp(token, "initialize", 1, { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gbrain-dock-integration", version: "1" } });
      expect(init.status).toBe(200);
      expect((init.body?.result?.serverInfo as { name?: string })?.name).toBe("gbrain");
      const tools = await mcp(token, "tools/list", 2);
      expect(tools.status).toBe(200);
      const names = ((tools.body?.result?.tools as { name: string }[]) ?? []).map((t) => t.name);
      expect(names.length).toBeGreaterThan(0);
      expect(names).toContain("search");
      const wrong = await mcp("gbrain_not-a-valid-token-0000000000000000", "tools/list", 3);
      expect(wrong.status).toBe(401);
    },
    STEP_TIMEOUT,
  );

  test(
    "a restart job takes the server down and brings it back; the queue records it",
    async () => {
      const before = readServerPid(freshCtx())!;
      let sawDown = false;
      let watching = true;
      const watcher = (async () => {
        while (watching) {
          if (!(await probeHealth(port, { timeoutMs: 500 })).ok) sawDown = true;
          await Bun.sleep(50);
        }
      })();
      const queued = await api<QueueJob>("POST", "/server/restart");
      expect(queued.body.ok).toBe(true);
      expect(queued.body.data.kind).toBe("restart");
      const jobId = queued.body.data.id;
      const done = await waitFor("the restart job to finish", async () => {
        const q = await api<QueueSnapshot & { server: EngineStatus["server"] }>("GET", "/queue");
        const job = q.body.data.recent.find((j) => j.id === jobId);
        return job && q.body.data.server.state === "running" ? { job, server: q.body.data.server } : null;
      });
      watching = false;
      await watcher;
      expect(done.job.state).toBe("done");
      expect(done.job.finishedAt).not.toBeNull();
      expect(sawDown).toBe(true);
      expect(done.server.pid).not.toBe(before.pid);
      expect(realProcessOps.isAlive(before.pid)).toBe(false);
      expect((await probeHealth(port)).ok).toBe(true);
      expect(readFileSync(serverLogPath(ctx), "utf8")).toContain(`stopped gbrain server pid ${before.pid}`);
    },
    STEP_TIMEOUT,
  );

  test(
    "setup --apply while serve runs is delegated: the token is re-issued in a gbrain CLI job and the old one revoked",
    async () => {
      const oldToken = (await getSecret(ctx, "mcp-token"))!;
      rmSync(secretPath(ctx, "mcp-token"));
      const before = readServerPid(freshCtx())!;
      const r = await cli("setup", "--apply");
      expect(r.ok).toBe(true);
      expect(r.code).toBe("applied");
      const steps = (r.data as { steps: { id: string; outcome?: string; error?: string }[] }).steps;
      expect(steps.find((s) => s.id === "mcp-token")).toMatchObject({ outcome: "done" });

      const q = await api<QueueSnapshot>("GET", "/queue");
      const job = q.body.data.recent.find((j) => j.kind === "gbrain_cli");
      expect(job?.state).toBe("done");
      expect(job?.label).toContain("mcp-token");
      await healthyServer();
      expect(readServerPid(freshCtx())!.pid).not.toBe(before.pid);

      const newToken = (await getSecret(ctx, "mcp-token"))!;
      seenTokens.push(newToken);
      expect(newToken).not.toBe(oldToken);
      expect((await mcp(newToken, "tools/list", 4)).status).toBe(200);
      expect((await mcp(oldToken, "tools/list", 5)).status).toBe(401);
    },
    STEP_TIMEOUT,
  );

  test(
    "serve --stop ends the supervisor and the whole server tree; both ports are free",
    async () => {
      const sup = readSupervisor(freshCtx())!;
      const srv = readServerPid(freshCtx())!;
      const tree = await descendants(sup.pid);
      if (process.platform === "win32") {
        expect(tree).toContain(srv.pid);
        expect((await listeners([port, uiPort])).sort()).toEqual([srv.pid, sup.pid].sort());
      }
      const r = await cli("serve", "--stop");
      expect(r.ok).toBe(true);
      expect(r.code).toBe("stopped");
      expect(await Promise.race([serveChild!.exited, Bun.sleep(30_000).then(() => "timeout")])).toBe(0);
      const final = JSON.parse(await serveOut) as CommandResult<{ queue: QueueSnapshot }>;
      expect(final.code).toBe("stopped");
      expect(final.data!.queue.recent.map((j) => j.kind).sort()).toEqual(["gbrain_cli", "restart"]);

      expect(realProcessOps.isAlive(sup.pid)).toBe(false);
      await waitFor("the server tree to exit", async () => [srv.pid, ...tree].every((pid) => !realProcessOps.isAlive(pid)), 15_000);
      expect(readSupervisor(freshCtx())).toBeNull();
      expect(readServerPid(freshCtx())).toBeNull();
      expect(readUiToken(freshCtx())).toBeNull();
      expect((await probeHealth(port, { timeoutMs: 1000 })).answered).toBe(false);
      expect(await listeners([port, uiPort])).toEqual([]);
      expect(await portFree(port)).toBe(true);
      expect(await portFree(uiPort)).toBe(true);
      const again = await cli("serve", "--stop");
      expect(again.code).toBe("not_running");
    },
    STEP_TIMEOUT,
  );

  test(
    "a gbrain server left behind by a dead supervisor is found by pid file and command line, then killed",
    async () => {
      const c = freshCtx();
      const spawnOrphan = async () => {
        orphan = Bun.spawn([process.execPath, GBRAIN_CLI!, "serve", "--http", "--port", String(port), "--bind", "127.0.0.1", "--suppress-bootstrap-token"], {
          env: gbrainEnv(c),
          cwd: home,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
        });
        await waitFor("the orphan server", async () => (await probeHealth(port, { timeoutMs: 1000 })).ok);
        writeServerPid(c, { pid: orphan.pid, port, startedAt: new Date().toISOString() });
        return orphan.pid;
      };

      // serve --stop with no supervisor still stops the server the pid file names.
      const first = await spawnOrphan();
      expect(isGbrainHttpServer(await realProcessOps.commandLine(first), port)).toBe(true);
      const stopped = await cli("serve", "--stop");
      expect(stopped.code).toBe("stopped");
      expect((stopped.data as { orphanKilled: number | null }).orphanKilled).toBe(first);
      await waitFor("the first orphan to exit", async () => !realProcessOps.isAlive(first), 15_000);
      expect(await listeners([port])).toEqual([]);

      // serve at start does the same before it launches its own server.
      const second = await spawnOrphan();
      startServe();
      const status = await healthyServer();
      expect(status.server.pid).not.toBe(second);
      await waitFor("the second orphan to exit", async () => !realProcessOps.isAlive(second), 15_000);
      expect(readFileSync(serverLogPath(c), "utf8")).toContain(`killed orphaned gbrain server pid ${second}`);

      const sup = readSupervisor(freshCtx())!;
      const tree = await descendants(sup.pid);
      const r = await cli("serve", "--stop");
      expect(r.code).toBe("stopped");
      expect(await Promise.race([serveChild!.exited, Bun.sleep(30_000).then(() => "timeout")])).toBe(0);
      await serveOut;
      await waitFor("the server tree to exit", async () => tree.every((pid) => !realProcessOps.isAlive(pid)), 15_000);
      expect(await listeners([port, uiPort])).toEqual([]);
      expect(await portFree(port)).toBe(true);
      expect(await portFree(uiPort)).toBe(true);
    },
    STEP_TIMEOUT,
  );

  test("no MCP token or API key appears in any command result, API answer or file under the state dir", () => {
    expect(seenTokens.length).toBe(2);
    const secrets = [...seenTokens, DUMMY_KEY];
    for (const text of transcripts) for (const s of secrets) expect(text.includes(s)).toBe(false);
    const files = filesUnder(ctx.stateDir);
    expect(files.some((f) => f.endsWith("gbrain-server.log"))).toBe(true);
    // The secret store itself holds the value on isolated (--home) runs outside Windows: it must be owner-only instead.
    const store = join(ctx.stateDir, "secrets");
    for (const f of files.filter((file) => process.platform !== "win32" && file.startsWith(store))) expect(statSync(f).mode & 0o077).toBe(0);
    for (const f of files.filter((file) => process.platform === "win32" || !file.startsWith(store))) {
      const text = readFileSync(f, "latin1");
      for (const s of secrets) if (text.includes(s)) throw new Error(`${f} contains a secret`);
    }
  });
});
