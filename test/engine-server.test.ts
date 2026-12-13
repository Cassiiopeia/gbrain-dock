import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { isGbrainHttpServer, type ProcessOps } from "../src/serve/proc.ts";
import { readServerPid, serverLogPath, serverPidPath, writeServerPid } from "../src/serve/runtime.ts";
import { GbrainServer, type ChildHandle, type SpawnFn } from "../src/serve/server.ts";
import { tempCtx } from "./engine-helpers.ts";

interface FakeChild extends ChildHandle {
  exit(code: number): void;
}

function harness(opts: { foreign?: boolean } = {}) {
  const ctx = tempCtx({ config: { port: 3197 } });
  const alive = new Set<number>();
  const cmdlines = new Map<number, string>();
  const killed: number[] = [];
  const children: FakeChild[] = [];
  const spawned: string[][] = [];
  let nextPid = 1000;
  let healthy = false;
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
    spawned.push(cmd);
    const pid = nextPid++;
    alive.add(pid);
    let resolve!: (n: number) => void;
    const exited = new Promise<number>((r) => (resolve = r));
    const child: FakeChild = {
      pid,
      exited,
      exit: (code) => {
        alive.delete(pid);
        healthy = false;
        resolve(code);
      },
    };
    children.push(child);
    o.onOutput("gbrain", "listening token=abcdefabcdef123456 Authorization: Bearer abcdefghijklmnop");
    setTimeout(() => (healthy = alive.has(pid)), 20);
    return child;
  };
  const server = new GbrainServer(ctx, {
    proc,
    spawn,
    health: async () => (opts.foreign ? { ok: true, version: "x", answered: true } : healthy ? { ok: true, version: "0.60.test", answered: true } : { ok: false, version: null, answered: false }),
    locate: () => ({ bun: "C:/bun/bun.exe", cli: "C:/g/src/cli.ts" }),
    apiKey: async () => "sk-test-secret-value-123456",
    // Without this stub the real port 3197 is probed, and anything listening there fails the suite.
    portInUse: async () => false,
    freePort: async () => null,
    timing: { startTimeoutMs: 2000, healthIntervalMs: 30, failThreshold: 2, backoffBaseMs: 20, backoffMaxMs: 80, stableMs: 10_000 },
  });
  return { ctx, server, alive, cmdlines, killed, children, spawned, setHealthy: (v: boolean) => (healthy = v) };
}

describe("gbrain server supervisor", () => {
  test("starts one server via bun cli.ts serve --http, records the pid and stops the tree", async () => {
    const h = harness();
    await h.server.start();
    expect(h.server.state).toBe("running");
    expect(h.server.version).toBe("0.60.test");
    expect(h.spawned[0]).toEqual(["C:/bun/bun.exe", "C:/g/src/cli.ts", "serve", "--http", "--port", "3197", "--bind", "127.0.0.1", "--suppress-bootstrap-token"]);
    expect(readServerPid(h.ctx)).toMatchObject({ pid: 1000, port: 3197 });
    await h.server.start();
    expect(h.spawned.length).toBe(1);
    await h.server.stop();
    expect(h.killed).toEqual([1000]);
    expect(h.server.state).toBe("stopped");
    expect(existsSync(serverPidPath(h.ctx))).toBe(false);
  });

  test("server output is logged with secrets masked", async () => {
    const h = harness();
    await h.server.start();
    await h.server.stop();
    const log = readFileSync(serverLogPath(h.ctx), "utf8");
    expect(log).toContain("[gbrain] listening");
    expect(log).not.toContain("abcdefabcdef123456");
    expect(log).not.toContain("abcdefghijklmnop");
  });

  test("an exited server is restarted with backoff", async () => {
    const h = harness();
    await h.server.start();
    h.children[0].exit(7);
    await Bun.sleep(5);
    expect(h.server.state).toBe("failed");
    expect(h.server.lastError).toContain("code 7");
    await h.server.waitHealthy(2000);
    expect(h.spawned.length).toBe(2);
    expect(h.server.state).toBe("running");
    await h.server.stop();
  });

  test("a server that stops answering /health is killed and restarted", async () => {
    const h = harness();
    await h.server.start();
    h.setHealthy(false);
    for (let i = 0; i < 100 && h.spawned.length < 2; i++) await Bun.sleep(20);
    expect(h.killed).toContain(1000);
    expect(h.spawned.length).toBe(2);
    await h.server.stop();
  });

  test("a port answered by a foreign server is never taken over", async () => {
    const h = harness({ foreign: true });
    await h.server.start();
    expect(h.spawned.length).toBe(0);
    expect(h.server.state).toBe("failed");
    expect(h.server.lastError).toContain("already in use");
    await h.server.stop();
    expect(h.killed).toEqual([]);
  });

  test("orphan cleanup kills only our recorded pid when it still is a gbrain HTTP server on our port", async () => {
    const h = harness();
    // recorded, alive, matching command line: killed
    h.alive.add(4242);
    h.cmdlines.set(4242, '"C:\\bun.exe" "C:\\g\\src\\cli.ts" serve --http --port 3197 --bind 127.0.0.1');
    writeServerPid(h.ctx, { pid: 4242, port: 3197, startedAt: "" });
    expect((await h.server.cleanupOrphan()).killed).toBe(4242);
    expect(h.killed).toEqual([4242]);

    // recorded pid reused by another program: untouched
    h.alive.add(4343);
    h.cmdlines.set(4343, "notepad.exe");
    writeServerPid(h.ctx, { pid: 4343, port: 3197, startedAt: "" });
    expect((await h.server.cleanupOrphan()).killed).toBeNull();

    // a gbrain server on another port (e.g. the owner's 3131): untouched
    h.alive.add(4444);
    h.cmdlines.set(4444, "bun cli.ts serve --http --port 3131");
    writeServerPid(h.ctx, { pid: 4444, port: 3131, startedAt: "" });
    expect((await h.server.cleanupOrphan()).killed).toBeNull();
    expect(h.killed).toEqual([4242]);
    expect(h.alive.has(4343) && h.alive.has(4444)).toBe(true);
    expect(existsSync(serverPidPath(h.ctx))).toBe(false);
  });

  test("command-line matching needs serve, --http and the exact port", () => {
    expect(isGbrainHttpServer("bun cli.ts serve --http --port 3191 --bind 127.0.0.1", 3191)).toBe(true);
    expect(isGbrainHttpServer("bun cli.ts serve --http --port 31910", 3191)).toBe(false);
    expect(isGbrainHttpServer("bun cli.ts serve --port 3191", 3191)).toBe(false);
    expect(isGbrainHttpServer("bun cli.ts serve --http --port 3131", 3191)).toBe(false);
    expect(isGbrainHttpServer(null, 3191)).toBe(false);
  });
});
