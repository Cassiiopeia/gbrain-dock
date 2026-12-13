import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { isOllamaModelInstalled, isOllamaServe, ollamaHostFromUrl, ollamaLogPath, ollamaPidPath, OllamaService, readOllamaPid } from "../src/serve/ollama.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import type { ChildHandle, SpawnFn } from "../src/serve/spawn.ts";
import { fakeFetch, jsonResponse, tempCtx } from "./engine-helpers.ts";

interface FakeChild extends ChildHandle {
  exit(code: number): void;
}

const URL_BASE = "http://127.0.0.1:11999";

function harness(opts: { external?: boolean; exe?: string | null; models?: string[]; config?: Record<string, unknown>; portTaken?: boolean } = {}) {
  const ctx = tempCtx({ config: { ollama: { url: URL_BASE, embeddingModel: "embeddinggemma", manage: true, ...(opts.config ?? {}) } } });
  const alive = new Set<number>();
  const cmdlines = new Map<number, string>();
  const killed: number[] = [];
  const children: FakeChild[] = [];
  const spawned: { cmd: string[]; env: Record<string, string>; cwd: string }[] = [];
  let nextPid = 2000;
  let serving = !!opts.external;
  const proc: ProcessOps = {
    isAlive: (pid) => alive.has(pid),
    commandLine: async (pid) => cmdlines.get(pid) ?? null,
    killTree: async (pid) => {
      killed.push(pid);
      alive.delete(pid);
      children.find((c) => c.pid === pid)?.exit(1);
    },
  };
  const spawn: SpawnFn = (cmd, o) => {
    spawned.push({ cmd, env: o.env, cwd: o.cwd });
    const pid = nextPid++;
    alive.add(pid);
    let resolve!: (n: number) => void;
    const exited = new Promise<number>((r) => (resolve = r));
    const child: FakeChild = {
      pid,
      exited,
      exit: (code) => {
        alive.delete(pid);
        serving = false;
        resolve(code);
      },
    };
    children.push(child);
    o.onOutput("ollama", "Listening on 127.0.0.1:11999");
    setTimeout(() => (serving = alive.has(pid)), 20);
    return child;
  };
  const fetch = fakeFetch({
    [`${URL_BASE}/api/version`]: () => {
      if (!serving) throw new TypeError("ECONNREFUSED");
      return jsonResponse({ version: "0.9.test" });
    },
    [`${URL_BASE}/api/tags`]: () => {
      if (!serving) throw new TypeError("ECONNREFUSED");
      return jsonResponse({ models: (opts.models ?? []).map((name) => ({ name })) });
    },
  });
  const exe = opts.exe === undefined ? "C:/tools/Ollama/ollama.exe" : opts.exe;
  const service = new OllamaService(ctx, {
    proc,
    spawn,
    fetch,
    locate: () => exe,
    portInUse: async () => !!opts.portTaken,
    freePort: async (start) => start + 1,
    timing: { startTimeoutMs: 2000, healthIntervalMs: 30, failThreshold: 2, backoffBaseMs: 20, backoffMaxMs: 80, stableMs: 10_000, probeTimeoutMs: 200 },
  });
  return { ctx, service, alive, cmdlines, killed, children, spawned, setServing: (v: boolean) => (serving = v) };
}

describe("ollama service", () => {
  test("an Ollama that already answers is used without spawning and is never stopped", async () => {
    const h = harness({ external: true });
    await h.service.start();
    expect(h.spawned.length).toBe(0);
    expect(h.service.state).toBe("external");
    expect((await h.service.status()).state).toBe("external");
    await h.service.stop();
    expect(h.killed).toEqual([]);
    expect((await h.service.status()).state).toBe("external");
  });

  test("spawns ollama serve with OLLAMA_HOST, OLLAMA_MODELS and the exe folder as cwd, and records the pid", async () => {
    const h = harness({ config: { modelsDir: "D:/models" } });
    await h.service.start();
    expect(h.service.state).toBe("running");
    expect(h.spawned[0].cmd).toEqual(["C:/tools/Ollama/ollama.exe", "serve"]);
    expect(h.spawned[0].cwd).toBe("C:/tools/Ollama");
    expect(h.spawned[0].env.OLLAMA_HOST).toBe("127.0.0.1:11999");
    expect(h.spawned[0].env.OLLAMA_MODELS).toBe("D:/models");
    expect(readOllamaPid(h.ctx)).toMatchObject({ pid: 2000, exe: "C:/tools/Ollama/ollama.exe" });
    const status = await h.service.status();
    expect(status).toMatchObject({ managed: true, state: "running", pid: 2000, version: "0.9.test", model: "embeddinggemma" });
    await h.service.start();
    expect(h.spawned.length).toBe(1);
    await h.service.stop();
    expect(readFileSync(ollamaLogPath(h.ctx), "utf8")).toContain("[ollama] Listening");
  });

  test("OLLAMA_MODELS is not set when modelsDir is null", async () => {
    const h = harness();
    await h.service.start();
    expect(h.spawned[0].env.OLLAMA_MODELS).toBeUndefined();
    await h.service.stop();
  });

  test("an exited Ollama is restarted with backoff", async () => {
    const h = harness();
    await h.service.start();
    h.children[0].exit(3);
    await Bun.sleep(5);
    expect(h.service.state).toBe("failed");
    expect(h.service.lastError).toContain("code 3");
    expect(existsSync(ollamaPidPath(h.ctx))).toBe(false);
    await h.service.waitReady(2000);
    expect(h.spawned.length).toBe(2);
    expect(h.service.state).toBe("running");
    expect(readOllamaPid(h.ctx)?.pid).toBe(2001);
    await h.service.stop();
  });

  test("an owned Ollama that stops answering is killed and restarted", async () => {
    const h = harness();
    await h.service.start();
    h.setServing(false);
    for (let i = 0; i < 100 && h.spawned.length < 2; i++) await Bun.sleep(20);
    expect(h.killed).toContain(2000);
    expect(h.spawned.length).toBe(2);
    await h.service.stop();
  });

  test("stop kills only the pid tree gbrain-dock started", async () => {
    const h = harness();
    h.alive.add(7777);
    await h.service.start();
    await h.service.stop();
    expect(h.killed).toEqual([2000]);
    expect(h.alive.has(7777)).toBe(true);
    expect(h.service.state).toBe("stopped");
    expect(existsSync(ollamaPidPath(h.ctx))).toBe(false);
  });

  test("orphan cleanup kills the recorded pid only when its command line is ollama serve", async () => {
    const h = harness();
    h.alive.add(4242);
    h.cmdlines.set(4242, '"C:\\Users\\u\\AppData\\Local\\Programs\\Ollama\\ollama.exe" serve');
    writeJsonAtomic(ollamaPidPath(h.ctx), { pid: 4242, exe: "ollama.exe", startedAt: "" });
    expect((await h.service.cleanupOrphan()).killed).toBe(4242);
    expect(h.killed).toEqual([4242]);

    h.alive.add(4343);
    h.cmdlines.set(4343, "notepad.exe");
    writeJsonAtomic(ollamaPidPath(h.ctx), { pid: 4343, exe: "ollama.exe", startedAt: "" });
    expect((await h.service.cleanupOrphan()).killed).toBeNull();
    expect(existsSync(ollamaPidPath(h.ctx))).toBe(false);

    writeJsonAtomic(ollamaPidPath(h.ctx), { pid: 4545, exe: "ollama.exe", startedAt: "" });
    expect((await h.service.cleanupOrphan()).note).toContain("stale");
    expect(h.killed).toEqual([4242]);
    expect(h.alive.has(4343)).toBe(true);
  });

  test("start cleans up a recorded orphan before spawning", async () => {
    const h = harness();
    h.alive.add(5151);
    h.cmdlines.set(5151, "ollama.exe serve");
    writeJsonAtomic(ollamaPidPath(h.ctx), { pid: 5151, exe: "ollama.exe", startedAt: "" });
    await h.service.start();
    expect(h.killed).toEqual([5151]);
    expect(h.spawned.length).toBe(1);
    await h.service.stop();
  });

  test("a missing ollama.exe fails with a clear message", async () => {
    const h = harness({ exe: null });
    await h.service.start();
    expect(h.spawned.length).toBe(0);
    expect(h.service.state).toBe("failed");
    expect(h.service.lastError).toMatch(/ollama(\.exe)? not found/);
    expect(h.service.snapshot()).toMatchObject({ state: "failed", pid: null });
    await h.service.stop();
  });

  test("status reports whether the embedding model is installed", async () => {
    const tagged = harness({ external: true, models: ["embeddinggemma:300m", "llama3:8b"] });
    expect((await tagged.service.status()).modelInstalled).toBe(true);
    const missing = harness({ external: true, models: ["embeddinggemma2:latest"] });
    expect((await missing.service.status()).modelInstalled).toBe(false);
    const down = harness();
    expect(await down.service.status()).toMatchObject({ state: "stopped", version: null, modelInstalled: false });
  });

  test("helpers", () => {
    expect(ollamaHostFromUrl("http://127.0.0.1:11434")).toBe("127.0.0.1:11434");
    expect(ollamaHostFromUrl("http://localhost:8080/")).toBe("localhost:8080");
    expect(ollamaHostFromUrl("not a url")).toBe("127.0.0.1:11434");
    expect(isOllamaServe("C:\\x\\ollama.exe serve")).toBe(true);
    expect(isOllamaServe("C:\\x\\ollama.exe runner --port 1")).toBe(false);
    expect(isOllamaServe(null)).toBe(false);
    expect(isOllamaModelInstalled(["embeddinggemma"], "embeddinggemma")).toBe(true);
    expect(isOllamaModelInstalled(["embeddinggemma:latest"], "embeddinggemma")).toBe(true);
  });

  test("a port held by another program moves gbrain-dock's Ollama to a free port and saves it for gbrain-dock and gbrain", async () => {
    const h = harness({ portTaken: true });
    writeJsonAtomic(`${h.ctx.gbrainHome}/.gbrain/config.json`, { engine: "pglite", provider_base_urls: { openai: "http://x/v1" } });
    await h.service.start();
    expect(h.spawned[0].env.OLLAMA_HOST).toBe("127.0.0.1:12001");
    const saved = JSON.parse(readFileSync(`${h.ctx.stateDir}/config.json`, "utf8"));
    expect(saved.ollama.url).toBe("http://127.0.0.1:12001");
    expect(saved.ollama.manage).toBe(true);
    const brain = JSON.parse(readFileSync(`${h.ctx.gbrainHome}/.gbrain/config.json`, "utf8"));
    expect(brain.provider_base_urls).toEqual({ openai: "http://x/v1", ollama: "http://127.0.0.1:12001/v1" });
    expect(h.ctx.config.ollama.url).toBe("http://127.0.0.1:12001");
    await h.service.stop();
  });

  test("an Ollama already answering on the port is reused, not moved", async () => {
    const h = harness({ external: true, portTaken: true });
    await h.service.start();
    expect(h.spawned.length).toBe(0);
    expect(h.ctx.config.ollama.url).toBe(URL_BASE);
  });
});
