// What the screen shows about the user's own gbrain: found read-only, no secret kept, and what a separate start would create.

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { BUNDLE_ID } from "../src/core/product.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import type { Ctx } from "../src/core/context.ts";
import { databaseEndpointOf, findExistingGbrain, isTunnelLocalPort } from "../src/onboarding/existing-gbrain.ts";
import { scheduledTaskNamesMentioningGbrain } from "../src/onboarding/existing-gbrain-background.ts";
import { planSeparateStart } from "../src/onboarding/existing-gbrain-separate.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const row = (pid: number, commandLine: string) => ({ pid, commandLine });
const SECRET = "p4ssw0rd-do-not-show";

/** The user's brain in a Postgres database at `url`, as on a PC whose gbrain talks to a shared database. */
function homeWithPostgresBrain(url: string): Ctx {
  const ctx = homeWithGbrain({ isUserInstalled: true });
  writeFileSync(join(ctx.home, ".gbrain", "config.json"), JSON.stringify({ engine: "postgres", database_url: url }));
  return ctx;
}

const noInUse = async () => false;

describe("the database address", () => {
  test("only host and port are kept; the user and password never are", () => {
    expect(databaseEndpointOf(`postgresql://me:${SECRET}@127.0.0.1:15433/brain`)).toEqual({ host: "127.0.0.1", port: 15433 });
    expect(databaseEndpointOf("not a url")).toBeNull();
  });

  test("an ssh -L forward of that local port is a tunnel to another computer", () => {
    const processes = [row(1, "/usr/bin/ssh -N -L 15433:db.internal:5432 me@gateway"), row(2, "/usr/bin/vim a.md")];
    expect(isTunnelLocalPort(processes, 15433)).toBe(true);
    expect(isTunnelLocalPort(processes, 15434)).toBe(false);
    expect(isTunnelLocalPort([row(3, "ssh -N -L 127.0.0.1:15433:db.internal:5432 me@gateway")], 15433)).toBe(true);
  });
});

describe("finding the user's own gbrain", () => {
  test("a Postgres brain reached through an ssh tunnel is remote, and no secret reaches the view", async () => {
    const ctx = homeWithPostgresBrain(`postgresql://me:${SECRET}@127.0.0.1:15433/brain`);
    const view = await findExistingGbrain(ctx, { listProcesses: async () => [row(7, "ssh -N -L 15433:db.internal:5432 me@gateway"), row(22639, "bun /x/gbrain/src/cli.ts serve --http --port 3134 --bind 127.0.0.1")], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view).toMatchObject({ isFound: true, isPending: true, choice: null });
    expect(view.brain).toMatchObject({ engine: "postgres", databaseEndpoint: "127.0.0.1:15433", isRemote: true, canCopy: false });
    expect(view.servers).toEqual([{ pid: 22639, port: 3134 }]);
    expect(JSON.stringify(view)).not.toContain(SECRET);
    expect(JSON.stringify(view)).not.toContain("me@");
  });

  test("a Postgres brain on this PC with no tunnel is local; one on another host, or an unreadable address, counts as shared", async () => {
    const probes = { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null };
    expect((await findExistingGbrain(homeWithPostgresBrain("postgresql://me@127.0.0.1:5432/brain"), probes)).brain?.isRemote).toBe(false);
    expect((await findExistingGbrain(homeWithPostgresBrain("postgresql://me@db.example.com:5432/brain"), probes)).brain?.isRemote).toBe(true);
    expect((await findExistingGbrain(homeWithPostgresBrain("not a url"), probes)).brain).toMatchObject({ isRemote: true, databaseEndpoint: null });
  });

  test("a PGlite brain is a folder: it can be copied, and its size is known", async () => {
    const view = await findExistingGbrain(homeWithGbrain({ isUserInstalled: true }), { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view.brain).toMatchObject({ engine: "pglite", isRemote: false, canCopy: true });
    expect(view.brain?.sizeBytes).toBeGreaterThan(0);
  });

  test("background jobs and AI tools are listed by name only; gbrain-dock's own LaunchAgent is not one of them", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const agents = join(ctx.home, "Library", "LaunchAgents");
    mkdirSync(agents, { recursive: true });
    const plist = (label: string, extra = "") => `<plist><dict><key>Label</key><string>${label}</string>${extra}</dict></plist>`;
    writeFileSync(join(agents, "me.gbrain-tunnel.plist"), plist("me.gbrain-tunnel", `<key>ProgramArguments</key><array><string>ssh</string><string>-L</string><string>15433:x:5432</string><string>--token=${SECRET}</string></array>`));
    writeFileSync(join(agents, `${BUNDLE_ID}.plist`), plist(BUNDLE_ID, "<string>gbrain-dock</string>"));
    writeFileSync(join(agents, "other.plist"), plist("other.app"));
    const entries = { mcpServers: { gbrain: { type: "http", url: "https://brain.example.com/mcp", headers: { Authorization: `Bearer ${SECRET}` } }, other: { command: "x" } } };
    writeFileSync(join(ctx.home, ".claude.json"), JSON.stringify(entries));
    // The same entry in a second profile of the tool is listed once
    mkdirSync(join(ctx.home, ".claude-b"), { recursive: true });
    writeFileSync(join(ctx.home, ".claude-b", ".claude.json"), JSON.stringify(entries));
    const view = await findExistingGbrain(ctx, { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view.backgroundJobs).toEqual(["me.gbrain-tunnel"]);
    expect(view.connectedTools).toEqual([{ tool: "claude-code", serverName: "gbrain" }]);
    expect(JSON.stringify(view)).not.toContain(SECRET);
  });

  test("a Codex server's sub-table (http_headers) is part of its entry, not another server", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    mkdirSync(join(ctx.home, ".codex"), { recursive: true });
    writeFileSync(join(ctx.home, ".codex", "config.toml"), ["[mcp_servers.gbrain-team]", 'url = "https://brain.example.com/mcp"', "", "[mcp_servers.gbrain-team.http_headers]", `Authorization = "Bearer ${SECRET}"`, "", '[mcp_servers."gbrain-quoted"]', 'url = "https://other.example.com/mcp"'].join("\n"));
    const view = await findExistingGbrain(ctx, { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view.connectedTools).toEqual([{ tool: "codex", serverName: "gbrain-team" }, { tool: "codex", serverName: "gbrain-quoted" }]);
    expect(JSON.stringify(view)).not.toContain(SECRET);
  });

  test("a gbrain gbrain-dock installed is not 'found': nothing to ask", async () => {
    const view = await findExistingGbrain(homeWithGbrain({ isUserInstalled: false }), { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view).toMatchObject({ isFound: false, isPending: false, brain: null, backgroundJobs: [], connectedTools: [] });
  });

  test("looking changes nothing: the user's files are byte for byte the same", async () => {
    const ctx = homeWithPostgresBrain("postgresql://me@127.0.0.1:5432/brain");
    const claudeJson = join(ctx.home, ".claude.json");
    writeFileSync(claudeJson, JSON.stringify({ mcpServers: { gbrain: { url: "http://127.0.0.1:3134/mcp" } } }));
    const before = [readFileSync(claudeJson, "utf8"), readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")];
    await findExistingGbrain(ctx, { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect([readFileSync(claudeJson, "utf8"), readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")]).toEqual(before);
  });
});

describe("Windows scheduled tasks", () => {
  test("only tasks that mention gbrain are listed, without their folder", () => {
    const csv = ['"\\gbrain tunnel","N/A","Ready"', '"\\Microsoft\\Windows\\Defrag","N/A","Ready"', `"\\${BUNDLE_ID}","N/A","Ready"`].join("\r\n");
    expect(scheduledTaskNamesMentioningGbrain(csv)).toEqual(["gbrain tunnel"]);
  });
});

describe("what 'start a separate new gbrain' would create", () => {
  test("the brain folder is gbrain-dock's own, never the user's folder, and the port is not one the user's server holds", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const configuredPort = ctx.config.port;
    const plan = await planSeparateStart(ctx, [configuredPort, configuredPort + 1], async (port) => port === configuredPort + 2);
    expect(plan.brainHome).toBe(join(ctx.stateDir, "brain-home"));
    expect(plan.brainHome.startsWith(join(ctx.home, ".gbrain") + sep)).toBe(false);
    expect([configuredPort, configuredPort + 1, configuredPort + 2]).not.toContain(plan.port);
  });

  test("the configured port stays when nothing holds it", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    expect((await planSeparateStart(ctx, [3134], noInUse)).port).toBe(ctx.config.port);
  });

  test("the LaunchAgent gbrain-dock creates has its own name, none of the user's", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const agents = join(ctx.home, "Library", "LaunchAgents");
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, "me.gbrain-sync.plist"), `<plist><dict><key>Label</key><string>me.gbrain-sync</string></dict></plist>`);
    const view = await findExistingGbrain(ctx, { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view.backgroundJobs).not.toContain(BUNDLE_ID);
    expect(view.backgroundJobs).toEqual(["me.gbrain-sync"]);
  });
});

describe("what is found running", () => {
  test("gbrain-dock's own server is not listed: only servers someone else started", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    writeJsonAtomic(join(ctx.stateDir, "run", "gbrain-server.pid"), { pid: 4242, port: 3133, startedAt: "2026-12-19T00:00:00.000Z" });
    const serveRow = (pid: number, port: number) => row(pid, `bun /x/gbrain/src/cli.ts serve --http --port ${port} --bind 127.0.0.1`);
    const view = await findExistingGbrain(ctx, { listProcesses: async () => [serveRow(4242, 3133), serveRow(5151, 3134)], readScheduledTasks: async () => null, inUse: async () => false });
    expect(view.servers).toEqual([{ pid: 5151, port: 3134 }]);
  });
});
