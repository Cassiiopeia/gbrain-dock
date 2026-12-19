import { describe, expect, test } from "bun:test";
import { GbrainServer, type ChildHandle, type SpawnFn } from "../src/serve/server.ts";
import type { BrainHolder } from "../src/serve/brain-holder.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { tempCtx } from "./engine-helpers.ts";

const OWN_PORT = 3197;
const USER_SERVER_PID = 7777;
const userServer = (port: number | null): BrainHolder => ({ pid: USER_SERVER_PID, isServe: true, isHttp: true, port });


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

  test("maintenance is refused while the user's server holds the brain, and that server is never stopped", async () => {
    const h = serverWith({ current: userServer(OWN_PORT) }, { ok: true });
    await h.server.start();
    await expect(h.server.stop({ maintenance: true })).rejects.toThrow("maintenance needs the brain to itself");
    expect(h.server.snapshot().state).toBe("running");
    expect(h.killed).toEqual([]);
    await h.server.stop();
  });

});
