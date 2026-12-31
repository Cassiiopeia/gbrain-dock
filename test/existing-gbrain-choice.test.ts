// The answer about a gbrain the user already runs: which jobs may run, what is blocked, and that nothing changes before an answer.

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { existingGbrainStatePath, saveExistingGbrainChoice } from "../src/onboarding/existing-gbrain-choice.ts";
import { existingGbrainJobPolicy } from "../src/onboarding/existing-gbrain-hold.ts";
import { refuseUpdateOfUsersGbrain } from "../src/serve/api-existing-gbrain.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";
import { memoryRoutes } from "../src/serve/api-memory.ts";
import { fakeGbrain, freeLoopbackPorts } from "./engine-helpers.ts";
import { keptAsIs } from "../src/maintenance/kept-as-is.ts";
import { makeCliReader } from "../src/maintenance/mcp-cli.ts";
import type { McpClient } from "../src/maintenance/mcp-client.ts";
import { listMemory, parseMemoryQuery } from "../src/maintenance/memory-store.ts";

describe("what may run beside a gbrain the user installed first", () => {
  test("no answer yet: every job is held, nothing is blocked, and no file is written", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const policy = existingGbrainJobPolicy(ctx);
    expect(policy).toMatchObject({ isHeld: true, choice: null, isUpdateBlocked: false });
    expect(policy.enabledJobs.size).toBe(0);
    expect(() => readFileSync(existingGbrainStatePath(ctx))).toThrow();
  });
});

describe("the answer through the engine routes", () => {
  test("the gbrain Update is refused for a gbrain kept as is, and allowed again after another answer", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).toThrow(/does not update it/);
    saveExistingGbrainChoice(ctx, "later");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).not.toThrow();
  });
});

describe("the memory screen of a gbrain used as is", () => {
  test("lists what the gbrain CLI reads, with no token and nothing to delete", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    // /memory/own probes the server's port: the default one may be in use on this computer
    ctx.config.port = (await freeLoopbackPorts(1))[0]!;
    const gbrain = fakeGbrain((args) => ({ json: args[1] === "list_pages" ? [{ slug: "notes/own-note", source_id: "default", title: "Own note" }] : { facts: [] } }));
    const routes = memoryRoutes({ requestCtx: () => ctx, gbrain: () => gbrain });
    const url = new URL("http://app.test/memory");
    const answer = await routes["GET /memory"]!(new Request(url), url);
    expect(answer.data).toMatchObject({ items: [{ slug: "notes/own-note", deletable: false, isKeptAsIs: true }] });
    const own = new URL("http://app.test/memory/own");
    const home = await routes["GET /memory/own"]!(new Request(own), own);
    expect(home.data).toMatchObject({ isServerOn: false, recent: [{ slug: "notes/own-note", deletable: false }] });
    expect(gbrain.calls.every((args) => args[0] === "call")).toBe(true);
    // A gbrain command of the user's holds the brain: the list waits for it instead of running into the lock
    const lock = join(ctx.gbrainHome, ".gbrain", "brain.pglite", ".gbrain-lock");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "lock"), JSON.stringify({ pid: process.pid, subcommand: "import" }));
    const calls = gbrain.calls.length;
    const busy = await routes["GET /memory/own"]!(new Request(own), own);
    expect(busy.data).toMatchObject({ isBusy: true, pages: null, recent: [] });
    expect(await keptAsIs(ctx, fakeGbrain(() => ({ exitCode: 1 })))).toEqual({ problem: null });
    expect(gbrain.calls.length).toBe(calls);
  });

  test("a search reads every save time in one call, and a hit without one in time shows no date", async () => {
    const hit = (slug: string) => ({ slug, source_id: "default", title: slug, chunk_text: "printer", effective_date: "2026-01-01" });
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const reader = (listed: () => Promise<unknown>): McpClient => ({
      ...makeCliReader(fakeGbrain(() => ({}))),
      callTool: async (name, args) => {
        calls.push({ name, args });
        if (name === "query") return [hit("notes/old"), hit("notes/unlisted")];
        return name === "list_pages" ? listed() : { facts: [] };
      },
    });
    const query = parseMemoryQuery({ q: "printer" });
    const found = await listMemory(reader(async () => [{ slug: "notes/old", source_id: "default", updated_at_iso: "2025-12-31T20:00:00Z" }]), [], query);
    expect(found.items.map((item) => item.date)).toEqual(["2025-12-31T20:00:00Z", null]);
    expect(calls.filter((call) => call.name === "list_pages")).toEqual([{ name: "list_pages", args: expect.objectContaining({ limit: 1_000_000 }) }]);
    const late = await listMemory(reader(() => new Promise(() => {})), [], query, 20);
    expect(late.items.map((item) => [item.slug, item.date])).toEqual([["notes/old", null], ["notes/unlisted", null]]);
  });

  test("used as is is a normal state: broken only when the brain cannot be read, gone once a job is switched on", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    expect(await keptAsIs(ctx, fakeGbrain(() => ({ json: [] })))).toEqual({ problem: null });
    const other = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(other, "use-as-is");
    expect(await keptAsIs(other, fakeGbrain(() => ({ exitCode: 1 })))).toEqual({ problem: "unreadable" });
    // A failed read is not remembered: once the user repaired it, the next look says so
    expect(await keptAsIs(other, fakeGbrain(() => ({ json: [] })))).toEqual({ problem: null });
    saveExistingGbrainChoice(ctx, "use-as-is", ["summaries"]);
    expect(await keptAsIs(ctx)).toBeNull();
  });
});
