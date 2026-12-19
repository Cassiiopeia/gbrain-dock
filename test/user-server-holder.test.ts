// A Postgres brain has no lock file: the user's own running gbrain server is found by its command line, and gbrain-dock starts no second one.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { markGbrainInstalledByDock } from "../src/core/gbrain-install-record.ts";
import { listProcessCommandLines } from "../src/serve/proc.ts";
import { startSupervisor } from "../src/serve/supervisor.ts";
import { findServeHttpHolder } from "../src/serve/user-server-holder.ts";
import { freeLoopbackPorts } from "./engine-helpers.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const row = (pid: number, commandLine: string) => ({ pid, commandLine });

describe("finding the user's gbrain server in the process list", () => {
  test("bun running gbrain's cli.ts with serve --http: the holder, with its port", () => {
    const holder = findServeHttpHolder([row(10, "/usr/bin/vim notes.md"), row(22639, "/Users/me/.bun/bin/bun /Users/me/.bun/install/global/node_modules/gbrain/src/cli.ts serve --http --port 3134 --bind 127.0.0.1")], []);
    expect(holder).toEqual({ pid: 22639, isServe: true, isHttp: true, port: 3134 });
  });

  test("a gbrain executable, with --port=N or no port at all", () => {
    expect(findServeHttpHolder([row(5, "C:\\Users\\me\\.bun\\bin\\gbrain.exe serve --http --port=3200")], [])?.port).toBe(3200);
    expect(findServeHttpHolder([row(6, "gbrain serve --http")], [])).toMatchObject({ pid: 6, port: null });
  });

  test("gbrain-dock's own processes, a stdio session and other programs are not holders", () => {
    const rows = [
      row(1, "bun /x/gbrain/src/cli.ts serve --http --port 3131"),
      row(2, "bun /x/gbrain/src/cli.ts serve"),
      row(3, "bun /x/other-app/server.ts serve --http --port 8080"),
      row(4, "bun /x/gbrain/src/cli.ts import ./docs"),
    ];
    expect(findServeHttpHolder(rows, [1])).toBeNull();
  });
});

describe("gbrain-dock next to the user's own gbrain server on a Postgres brain", () => {
  const children: Bun.Subprocess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) child.kill();
  });

  /** A real process whose command line reads `bun <tmp>/gbrain/src/cli.ts serve --http --port N`, like the user's server. */
  function startUserServer(port: number): number {
    const cli = join(mkdtempSync(join(tmpdir(), "gbrain-dock-user-serve-")), "gbrain", "src", "cli.ts");
    mkdirSync(join(cli, ".."), { recursive: true });
    writeFileSync(cli, "setTimeout(() => {}, 60000);\n");
    const child = Bun.spawn([process.execPath, cli, "serve", "--http", "--port", String(port)], { stdout: "ignore", stderr: "ignore" });
    children.push(child);
    return child.pid;
  }

  async function postgresHome(opts: { dockPort: number; uiPort: number; isDockManaged: boolean }) {
    const ctx = homeWithGbrain({ isUserInstalled: !opts.isDockManaged, config: { port: opts.dockPort, uiPort: opts.uiPort } });
    rmSync(join(ctx.home, ".gbrain", "brain.pglite"), { recursive: true });
    writeFileSync(join(ctx.home, ".gbrain", "config.json"), JSON.stringify({ engine: "postgres", database_url: "postgres://user@db.example/brain" }));
    if (opts.isDockManaged) markGbrainInstalledByDock(ctx);
    return ctx;
  }

  async function startDock(ctx: Awaited<ReturnType<typeof postgresHome>>, userPid: number, isUserServerHealthy: boolean) {
    const spawned: string[][] = [];
    let endChild: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => (endChild = resolve));
    const sup = await startSupervisor(ctx, {
      freePort: async (start) => start,
      // The real process list, narrowed to the process this test started: other gbrain servers on the PC do not matter
      processList: async () => (await listProcessCommandLines())?.filter((processRow) => processRow.pid === userPid) ?? null,
      harnessCtx: async (c) => ({ ...c, mcp: { url: "http://127.0.0.1:1/mcp", token: "t" }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: null }) } }),
      server: {
        proc: { isAlive: () => false, commandLine: async () => null, killTree: async () => endChild(0) },
        spawn: (argv) => (spawned.push(argv), { pid: 9004, exited }),
        health: async () => (isUserServerHealthy ? { ok: true, version: "0.60.user", answered: true } : { ok: false, version: null, answered: false }),
        portInUse: async () => false,
        locate: () => ({ bun: "bun", cli: "cli.ts" }),
        apiKey: async () => null,
        timing: { startTimeoutMs: 100 },
      },
      ui: null,
      stopPollMs: 50,
      scheduleTickMs: 0,
    });
    // Listing processes takes seconds on Windows (PowerShell start): wait for the start to settle instead of a fixed time
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && spawned.length === 0 && sup.server.snapshot().state === "starting") await Bun.sleep(100);
    return { sup, spawned };
  }

  test("on another port: no second server, the failed state names the user's server and how to go on", async () => {
    const [dockPort, userPort, uiPort] = await freeLoopbackPorts(3);
    const userPid = startUserServer(userPort!);
    const { sup, spawned } = await startDock(await postgresHome({ dockPort: dockPort!, uiPort: uiPort!, isDockManaged: false }), userPid, false);
    try {
      expect(spawned).toEqual([]);
      const snapshot = sup.server.snapshot();
      expect(snapshot.state).toBe("failed");
      expect(snapshot.external).toMatchObject({ pid: userPid, port: userPort, mode: "blocked" });
    } finally {
      await sup.stop("test");
    }
  });

  test("on gbrain-dock's own port: the user's server is used as is, still no second server", async () => {
    const [dockPort, uiPort] = await freeLoopbackPorts(2);
    const userPid = startUserServer(dockPort!);
    const { sup, spawned } = await startDock(await postgresHome({ dockPort: dockPort!, uiPort: uiPort!, isDockManaged: false }), userPid, true);
    try {
      expect(spawned).toEqual([]);
      expect(sup.server.snapshot()).toMatchObject({ state: "running", external: { pid: userPid, mode: "adopted" } });
    } finally {
      await sup.stop("test");
    }
  });

  test("a gbrain-dock-managed gbrain keeps today's behavior: its own server starts", async () => {
    const [dockPort, userPort, uiPort] = await freeLoopbackPorts(3);
    const userPid = startUserServer(userPort!);
    const { sup, spawned } = await startDock(await postgresHome({ dockPort: dockPort!, uiPort: uiPort!, isDockManaged: true }), userPid, false);
    try {
      expect(spawned.length).toBe(1);
    } finally {
      await sup.stop("test");
    }
  });
});
