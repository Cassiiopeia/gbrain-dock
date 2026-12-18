import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { portOfCommandWords, readBrainHolder } from "../src/serve/brain-holder.ts";
import { decideExternalServer } from "../src/serve/external-server.ts";
import { GbrainServer, type ChildHandle, type SpawnFn } from "../src/serve/server.ts";
import type { BrainHolder } from "../src/serve/brain-holder.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { externalServerAlert } from "../src/ui/engine-mappers.ts";
import { tempCtx } from "./engine-helpers.ts";

const OWN_PORT = 3197;
const USER_SERVER_PID = 7777;
const userServer = (port: number | null): BrainHolder => ({ pid: USER_SERVER_PID, isServe: true, isHttp: true, port });

/** A PGLite brain under the test home with a gbrain lock file as `gbrain serve --http --port 3197` writes it. */
function brainWithLock(record: Record<string, unknown> | null) {
  const ctx = tempCtx({ config: { port: OWN_PORT } });
  const brain = join(ctx.gbrainHome, ".gbrain");
  const database = join(brain, "brain.pglite");
  mkdirSync(join(database, ".gbrain-lock"), { recursive: true });
  writeFileSync(join(brain, "config.json"), JSON.stringify({ engine: "pglite", database_path: database }));
  if (record) writeFileSync(join(database, ".gbrain-lock", "lock"), JSON.stringify(record));
  return ctx;
}

describe("reading who holds the brain", () => {
  test("a live `gbrain serve --http --port N` is an HTTP server on that port", () => {
    const ctx = brainWithLock({ pid: 4242, argv: ["/x/gbrain/src/cli.ts", "serve", "--http", "--port", "3134", "--bind", "127.0.0.1"], subcommand: "serve" });
    expect(readBrainHolder(ctx, () => true)).toEqual({ pid: 4242, isServe: true, isHttp: true, port: 3134 });
  });

  test("an AI tool's stdio session and a one-off command are not HTTP servers", () => {
    const stdio = brainWithLock({ pid: 5, argv: ["/x/cli.ts", "serve", "--surface", "starter"], subcommand: "serve" });
    expect(readBrainHolder(stdio, () => true)).toMatchObject({ isServe: true, isHttp: false, port: null });
    const command = brainWithLock({ pid: 6, argv: ["/x/cli.ts", "embed", "--stale"], subcommand: "embed" });
    expect(readBrainHolder(command, () => true)).toMatchObject({ isServe: false, isHttp: false });
  });

  test("a dead owner, a missing lock and a missing brain hold nothing", () => {
    expect(readBrainHolder(brainWithLock({ pid: 4242, subcommand: "serve", argv: ["serve", "--http"] }), () => false)).toBeNull();
    expect(readBrainHolder(brainWithLock(null), () => true)).toBeNull();
    expect(readBrainHolder(tempCtx(), () => true)).toBeNull();
  });

  test("the port is read from --port N and --port=N, and only when valid", () => {
    expect(portOfCommandWords(["serve", "--port=3140"])).toBe(3140);
    expect(portOfCommandWords(["serve", "--http"])).toBeNull();
    expect(portOfCommandWords(["serve", "--port", "99999"])).toBeNull();
  });
});

describe("what gbrain-dock does about a server the user started", () => {
  test("nothing relevant holds the brain: gbrain-dock starts its own", () => {
    expect(decideExternalServer(null, [], OWN_PORT).action).toBe("spawn");
    expect(decideExternalServer({ ...userServer(OWN_PORT), isHttp: false }, [], OWN_PORT).action).toBe("spawn");
    expect(decideExternalServer(userServer(OWN_PORT), [USER_SERVER_PID], OWN_PORT).action).toBe("spawn");
  });

  test("a server on gbrain-dock's own port is used as is", () => {
    expect(decideExternalServer(userServer(OWN_PORT), [], OWN_PORT)).toEqual({ action: "adopt", external: { pid: USER_SERVER_PID, port: OWN_PORT, mode: "adopted", fix: null } });
    expect(decideExternalServer(userServer(null), [], OWN_PORT).action).toBe("adopt");
  });

  test("a server on another port blocks a second start and names the way to use it", () => {
    const decision = decideExternalServer(userServer(3134), [], OWN_PORT);
    expect(decision.action).toBe("block");
    if (decision.action !== "block") return;
    expect(decision.external).toEqual({ pid: USER_SERVER_PID, port: 3134, mode: "blocked", fix: "gbrain-dock config --set port=3134 --apply" });
    expect(decision.message).toContain("does not start a second server");
    expect(decision.message).toContain("gbrain-dock config --set port=3134 --apply");
  });
});

function serverWith(holder: { current: BrainHolder | null }, health: { ok: boolean }) {
  const ctx = tempCtx({ config: { port: OWN_PORT } });
  const alive = new Set<number>([USER_SERVER_PID]);
  const killed: number[] = [];
  const spawned: string[][] = [];
  const relocated: number[] = [];
  const exits = new Map<number, (code: number) => void>();
  let nextPid = 2000;
  const proc: ProcessOps = {
    isAlive: (pid) => alive.has(pid),
    commandLine: async () => null,
    killTree: async (pid) => {
      killed.push(pid);
      alive.delete(pid);
      exits.get(pid)?.(1);
    },
  };
  const spawn: SpawnFn = (cmd) => {
    spawned.push(cmd);
    const pid = nextPid++;
    alive.add(pid);
    return { pid, exited: new Promise<number>((resolve) => exits.set(pid, resolve)) } satisfies ChildHandle;
  };
  const server = new GbrainServer(ctx, {
    proc,
    spawn,
    brainHolder: () => holder.current,
    health: async () => (health.ok ? { ok: true, version: "0.60.user", answered: true } : { ok: false, version: null, answered: false }),
    locate: () => ({ bun: "bun", cli: "cli.ts" }),
    apiKey: async () => null,
    portInUse: async () => health.ok,
    freePort: async () => 4000,
    relocate: async (conflict) => (relocated.push(conflict.port), 4000),
    timing: { startTimeoutMs: 300, healthIntervalMs: 30, failThreshold: 2, backoffBaseMs: 20, backoffMaxMs: 80, stableMs: 10_000, portRecheckMs: 10 },
  });
  return { ctx, server, killed, spawned, relocated };
}

describe("GbrainServer next to a gbrain server the user started", () => {
  test("same port: it is used as is, no second server, no port move, nothing killed", async () => {
    const h = serverWith({ current: userServer(OWN_PORT) }, { ok: true });
    await h.server.start();
    const snapshot = h.server.snapshot();
    expect(snapshot.state).toBe("running");
    expect(snapshot.version).toBe("0.60.user");
    expect(snapshot.port).toBe(OWN_PORT);
    expect(snapshot.external).toMatchObject({ pid: USER_SERVER_PID, mode: "adopted" });
    expect(h.spawned).toEqual([]);
    expect(h.relocated).toEqual([]);
    await h.server.stop();
    expect(h.killed).toEqual([]);
    expect(h.server.snapshot().external).toBeNull();
  });

  test("another port: no second server and a failed state that says why and how to go on", async () => {
    const h = serverWith({ current: userServer(3134) }, { ok: false });
    await h.server.start();
    const snapshot = h.server.snapshot();
    expect(snapshot.state).toBe("failed");
    expect(snapshot.lastError).toContain("gbrain-dock config --set port=3134 --apply");
    expect(snapshot.external).toMatchObject({ port: 3134, mode: "blocked" });
    expect(h.spawned).toEqual([]);
    expect(h.relocated).toEqual([]);
    await Bun.sleep(150);
    expect(h.spawned).toEqual([]);
    await h.server.stop();
  });

  test("the user's server only listens on a port that does not answer: reported, not replaced", async () => {
    const h = serverWith({ current: userServer(null) }, { ok: false });
    await h.server.start();
    expect(h.server.snapshot().state).toBe("failed");
    expect(h.server.snapshot().external).toMatchObject({ port: null, mode: "blocked" });
    expect(h.spawned).toEqual([]);
    await h.server.stop();
  });

  test("maintenance is refused while the user's server holds the brain, and that server is never stopped", async () => {
    const h = serverWith({ current: userServer(OWN_PORT) }, { ok: true });
    await h.server.start();
    await expect(h.server.stop({ maintenance: true })).rejects.toThrow("maintenance needs the brain to itself");
    expect(h.server.snapshot().state).toBe("running");
    expect(h.killed).toEqual([]);
    await h.server.stop();
  });

  test("when the user's server is gone, the next start runs gbrain-dock's own server", async () => {
    const holder: { current: BrainHolder | null } = { current: userServer(3134) };
    const h = serverWith(holder, { ok: false });
    await h.server.start();
    expect(h.spawned).toEqual([]);
    holder.current = null;
    await h.server.start();
    expect(h.spawned.length).toBe(1);
    expect(h.server.snapshot().external).toBeNull();
    await h.server.stop();
  });
});

describe("dashboard alert for the user's own gbrain server", () => {
  test("adopted and blocked name the process and the way on", () => {
    expect(externalServerAlert(null)).toBeNull();
    const adopted = externalServerAlert({ pid: 7777, port: 3131, mode: "adopted", fix: null })!;
    expect(adopted.title).toContain("Using the gbrain server you started");
    expect(adopted.detail).toContain("7777");
    expect(adopted.command).toBeUndefined();
    const blocked = externalServerAlert({ pid: 7777, port: 3134, mode: "blocked", fix: "gbrain-dock config --set port=3134 --apply" })!;
    expect(blocked.detail).toContain("port 3134");
    expect(blocked.command).toBe("gbrain-dock config --set port=3134 --apply");
  });
});
