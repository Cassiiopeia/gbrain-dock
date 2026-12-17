import { describe, expect, test } from "bun:test";
import { MaintenanceQueue, type QueueServer } from "../src/serve/queue.ts";

function fakeServer(events: string[], opts: { failStart?: boolean } = {}): QueueServer {
  return {
    async stop(o) {
      events.push(o?.maintenance ? "stop(maintenance)" : "stop");
    },
    async start() {
      events.push("start");
    },
    async waitHealthy() {
      if (opts.failStart) throw new Error("not healthy");
      events.push("healthy");
    },
  };
}

describe("maintenance queue", () => {
  test("a job that reports a failure ends failed although it ran to the end", async () => {
    const q = new MaintenanceQueue(null);
    const { job, result } = q.submit({ kind: "maintenance", label: "import", run: async () => null, failure: () => "import: exit code 1" });
    await result;
    expect(q.get(job.id)).toMatchObject({ state: "failed", detail: "import: exit code 1" });
  });

  test("runs jobs one at a time in FIFO order around a server stop/start", async () => {
    const events: string[] = [];
    const q = new MaintenanceQueue(fakeServer(events));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = q.submit({ kind: "gbrain_cli", label: "a", run: async () => (await gate, events.push("run a"), "A") });
    const b = q.submit({ kind: "auth_token", label: "b", run: async () => (events.push("run b"), "B") });
    await Bun.sleep(10);
    const snap = q.snapshot();
    expect(snap.running?.label).toBe("a");
    expect(snap.queued.map((j) => j.label)).toEqual(["b"]);
    release();
    expect(await a.result).toBe("A");
    expect(await b.result).toBe("B");
    await q.idle();
    expect(events).toEqual(["stop(maintenance)", "run a", "start", "healthy", "stop(maintenance)", "run b", "start", "healthy"]);
    const done = q.snapshot();
    expect(done.running).toBeNull();
    expect(done.recent.map((j) => [j.label, j.state])).toEqual([
      ["b", "done"],
      ["a", "done"],
    ]);
    expect(done.recent[0].finishedAt).not.toBeNull();
  });

  test("a failing job is recorded, rejects its result and still restarts the server", async () => {
    const events: string[] = [];
    const q = new MaintenanceQueue(fakeServer(events));
    const j = q.submit({ kind: "gbrain_cli", label: "boom", run: async () => { throw new Error("exit 3"); } });
    await expect(j.result).rejects.toThrow("exit 3");
    await q.idle();
    expect(events).toEqual(["stop(maintenance)", "start", "healthy"]);
    expect(q.get(j.job.id)?.state).toBe("failed");
    expect(q.get(j.job.id)?.detail).toContain("exit 3");
  });

  test("restart job fails when the server does not come back", async () => {
    const q = new MaintenanceQueue(fakeServer([], { failStart: true }));
    const r = q.restart();
    await r.result;
    await q.idle();
    const job = q.get(r.job.id)!;
    expect(job.kind).toBe("restart");
    expect(job.state).toBe("failed");
    expect(job.detail).toContain("server restart");
  });

  test("stopServer false leaves the server alone", async () => {
    const events: string[] = [];
    const q = new MaintenanceQueue(fakeServer(events));
    await q.submit({ kind: "import", label: "x", stopServer: false, run: async () => events.push("run") }).result;
    await q.idle();
    expect(events).toEqual(["run"]);
  });
});
