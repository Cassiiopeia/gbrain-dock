// The first-run guide of the web UI: when it opens, the routes its screens use (engine and mock), and its pictures.

import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { connectBrain } from "../src/brains/brains.ts";
import { ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import type { FetchLike } from "../src/serve/probes.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { createUiApi } from "../src/ui/api.ts";
import { createMockAdapter } from "../src/ui/mock/store.ts";
import { createUiHandler, serveUiMount } from "../src/ui/server.ts";
import { jsonResponse, tempCtx } from "./engine-helpers.ts";

const TOKEN = "ui-guide-token-0123456789";
const homes: string[] = [];
const ctxFor = (apply: boolean) => {
  const ctx = tempCtx({ apply });
  homes.push(ctx.home);
  return ctx;
};
afterAll(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })));

/** A team server: admin API for the manager, MCP for whoever holds an active key. */
function teamServer() {
  const active = new Map<string, string>([["1", "owner-key-0000"]]);
  let next = 1;
  const fetchFn: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/admin/login") return new Response("{}", { headers: { "set-cookie": "gbrain_admin=s; Path=/" } });
    if (path === "/admin/api/sources") return jsonResponse([{ id: "common", name: "Common" }]);
    if (path === "/admin/api/api-keys/revoke") {
      active.delete(body.id);
      return jsonResponse({});
    }
    if (path === "/admin/api/api-keys") {
      if (!init?.body) return jsonResponse([]);
      const id = String(++next);
      active.set(id, `issued-key-${id}-abcdef`);
      return jsonResponse({ id, token: active.get(id) });
    }
    const bearer = (init?.headers as Record<string, string>).Authorization.replace("Bearer ", "");
    if (![...active.values()].includes(bearer)) return jsonResponse({ error: "invalid_token" }, 401);
    return jsonResponse({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "[]" }] } });
  };
  return { fetch: fetchFn, active };
}

/** The page's requests against a handler, as the screens send them. */
function page(handle: (req: Request) => Promise<Response>, port: number, token: string) {
  const host = `127.0.0.1:${port}`;
  return async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { host, [ENGINE_TOKEN_HEADER]: token };
    if (method !== "GET") headers["content-type"] = "application/json";
    const response = await handle(new Request(`http://${host}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
    return (await response.json()) as { ok: boolean; code?: string; error?: string; data?: any };
  };
}

/** A UI served by the engine of one home, as `gbrain-dock serve` composes it. */
function serve(fetchFn: FetchLike) {
  const ctx = ctxFor(true);
  const handler = createEngineHandler({
    ctx,
    token: TOKEN,
    queue: new MaintenanceQueue(null),
    server: { snapshot: () => ({ state: "stopped", pid: null, port: ctx.config.port, version: null, lastError: null }) },
    fetch: fetchFn,
    loadUpdate: async () => null,
    ui: serveUiMount(ctx, TOKEN),
  });
  return { ctx, call: page(handler, ctx.config.uiPort, TOKEN) };
}

const plainFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "secrets" ? [] : plainFiles(path);
    return [readFileSync(path, "utf8")];
  });

test("two homes, screen routes only: a manager makes an invite, a new home joins with it and searches", async () => {
  const server = teamServer();
  const manager = serve(server.fetch);
  await connectBrain(manager.ctx, { name: "Team", url: "http://team.test", key: "owner-key-0000", adminKey: "admin-token-of-the-manager" }, server.fetch);

  expect(await manager.call("POST", "/api/brains/invite", { id: "team", person: "" })).toMatchObject({ ok: false });
  const invite = (await manager.call("POST", "/api/brains/invite", { id: "team", person: "member-a", read: ["common"], write: null })).data;
  expect(invite.notice).toContain("key");

  const member = serve(server.fetch);
  expect((await member.call("GET", "/api/setup/detect")).data.setUp).toBe(false);
  expect((await member.call("GET", "/api/setup/modes")).data.modes.map((mode: { id: string }) => mode.id)).toEqual(["solo", "join-team", "host-team"]);
  const check = await member.call("POST", "/api/brains/invite/check", { text: invite.text });
  expect(check.data).toEqual({ name: "Team", url: "http://team.test/mcp" });
  expect((await member.call("POST", "/api/setup/step", { mode: "join-team", step: "invite" })).data).toMatchObject({ status: "needs_input", missing: ["invite"] });
  expect((await member.call("POST", "/api/setup/step", { mode: "join-team", step: "invite", answers: { invite: "nonsense" } })).code).toBe("bad_invite");
  const joined = await member.call("POST", "/api/setup/step", { mode: "join-team", step: "invite", answers: { invite: invite.text, device: "laptop" } });
  expect(joined.data.status).toBe("done");
  const detected = (await member.call("GET", "/api/setup/detect")).data;
  expect(detected.setUp).toBe(true);
  expect((await member.call("GET", `/api/brains/search?q=guide&brains=${detected.teamStores[0].id}`)).data.failed).toEqual([]);
  const key = JSON.parse(invite.text).key;
  expect(plainFiles(member.ctx.stateDir).join("\n")).not.toContain(key);

  await manager.call("POST", "/api/brains/keys/revoke", { id: "team", keyId: invite.keyId });
  const late = serve(server.fetch);
  const refused = await late.call("POST", "/api/setup/step", { mode: "join-team", step: "invite", answers: { invite: invite.text } });
  expect(refused.code).toBe("invite_refused");
  expect(refused.error).not.toContain(key);
  expect((await late.call("GET", "/api/setup/detect")).data.setUp).toBe(false);
  // Secrets go through the operating system's store, which takes seconds on Windows.
}, 60_000);

describe("mock preview", () => {
  const mock = (firstRun: boolean) => page(createUiHandler({ api: createUiApi(createMockAdapter({ firstRun })), token: TOKEN, port: () => 39140 }), 39140, TOKEN);
  const step = (call: ReturnType<typeof page>, mode: string, id: string, answers?: Record<string, string>) => call("POST", "/api/setup/step", { mode, step: id, answers });
  const invite = (key: string) => JSON.stringify({ kind: "gbrain-dock-invite", version: 1, name: "Team", url: "https://brain.example.com", key });

  test("a set-up preview is set up; a first run is not, and finishing solo makes it so", async () => {
    expect((await mock(false)("GET", "/api/setup/detect")).data.setUp).toBe(true);
    const call = mock(true);
    expect((await call("GET", "/api/setup/detect")).data).toMatchObject({ setUp: false, teamStores: [] });
    expect((await step(call, "solo", "programs")).data.status).toBe("done");
    expect((await step(call, "solo", "programs")).data.status).toBe("already");
    expect((await step(call, "solo", "store", { apiKey: "key-that-will-fail" })).data.status).toBe("failed");
    expect((await step(call, "solo", "store", { apiKey: "sk-mock-0000000000" })).data.status).toBe("done");
    expect((await call("GET", "/api/setup/detect")).data.setUp).toBe(true);
  });

  test("a first run can be walked to the end alone, with the store's optional key left empty", async () => {
    const call = mock(true);
    const { modes } = (await call("GET", "/api/setup/modes")).data;
    const solo = modes.find((mode: { id: string }) => mode.id === "solo");
    expect(solo.steps.map((entry: { id: string }) => entry.id)).toContain("ai-tools");
    for (const { id } of solo.steps.filter((entry: { id: string }) => entry.id !== "ai-tools")) expect((await step(call, "solo", id)).data.status).toBe("done");
    // The AI-tools step connects each listed tool itself, as the page does.
    const tools = (await call("GET", "/api/harnesses")).data;
    for (const { target } of tools) expect((await call("POST", "/api/harnesses/apply", { harness: target.harness, targetId: target.id, operation: "install", confirmed: true })).ok).toBe(true);
    expect((await step(call, "solo", "store")).data.status).toBe("already");
    expect((await call("GET", "/api/setup/detect")).data).toMatchObject({ setUp: true, localStore: { initialized: true } });
    expect((await call("GET", "/api/brains/search?q=guide&brains=local")).data.hits.length).toBe(1);
  });

  test("join: a refused key, a repeated store and a wrong file each say why", async () => {
    const call = mock(true);
    expect((await step(call, "join-team", "invite", { invite: invite("revoked-key") })).code).toBe("invite_refused");
    expect((await step(call, "join-team", "invite", { invite: "{}" })).code).toBe("bad_invite");
    expect((await step(call, "join-team", "invite", { invite: invite("good-key") })).data.status).toBe("done");
    expect((await step(call, "join-team", "invite", { invite: invite("good-key") })).ok).toBe(false);
    expect((await step(call, "join-team", "team-ai-tools")).data.status).toBe("done");
    expect((await step(call, "host-team", "anything")).code).toBe("not_found");
  });

  test("a manager's invite is read-only unless a project to write is chosen", async () => {
    const call = mock(false);
    const readOnly = (await call("POST", "/api/brains/invite", { id: "platform", person: "member-c", read: ["common"], write: null })).data;
    const writer = (await call("POST", "/api/brains/invite", { id: "platform", person: "member-d", read: ["common"], write: "server" })).data;
    const keys = (await call("GET", "/api/brains/access?id=platform")).data.keys;
    expect(keys.find((key: { id: string }) => key.id === readOnly.keyId)).toMatchObject({ projects: ["common"], write: null });
    expect(keys.find((key: { id: string }) => key.id === writer.keyId)).toMatchObject({ write: "server" });
  });
});

test("the guide opens by itself only on a PC with nothing set up", async () => {
  const stored = new Map<string, string>();
  let detect: unknown = { setUp: false };
  let flow: unknown = { status: "needs_api_key" };
  const answer = (data: unknown) => (data === null ? Response.json({ ok: false, error: "down" }, { status: 503 }) : Response.json({ ok: true, data }));
  const saved = { document: (globalThis as any).document, sessionStorage: (globalThis as any).sessionStorage, fetch: globalThis.fetch };
  Object.assign(globalThis, {
    document: { querySelector: () => null },
    sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
    fetch: async (path: string) => answer(path === "/api/setup/detect" ? detect : flow),
  });
  try {
    const { shouldOpenGuide } = await import("../assets/ui/views/guide.js" as string);
    expect(await shouldOpenGuide()).toBe(true);
    flow = null;
    expect(await shouldOpenGuide()).toBe(true);
    flow = { status: "running" };
    expect(await shouldOpenGuide()).toBe(false);
    flow = { status: "idle" };
    detect = { setUp: true };
    expect(await shouldOpenGuide()).toBe(false);
    detect = null;
    expect(await shouldOpenGuide()).toBe(false);
    detect = { setUp: false };
    stored.set("gbrain-dock-guide-later", "1");
    expect(await shouldOpenGuide()).toBe(false);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("every moving part of the slide pictures stops when motion is reduced", () => {
  const css = readFileSync(join(import.meta.dir, "..", "assets", "ui", "guide.css"), "utf8");
  const [moving, reduced] = css.split("@media (prefers-reduced-motion: reduce)");
  const animated = [...moving!.matchAll(/^\.([\w-]+) \{ animation:/gm)].map((match) => match[1]!);
  expect(animated.length).toBeGreaterThan(5);
  // The team and data dots share .gs-dot, the rows are covered by .gs-row.
  const stopped = ["gs-dot", "gs-row", "gs-ring", "gs-letter"];
  for (const name of stopped) expect(reduced).toContain(`.${name}`);
  expect(animated.filter((name) => !stopped.includes(name) && !/^gs-(in|out|team)|^gs-row-/.test(name))).toEqual([]);
});
