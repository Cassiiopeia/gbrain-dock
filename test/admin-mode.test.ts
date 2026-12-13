import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managementAddress } from "../src/admin/connection.ts";
import { parseArgs } from "../src/cli.ts";
import { adminCommand } from "../src/commands/admin.ts";
import { applyConfigPatch } from "../src/commands/config.ts";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { ENGINE_API_PREFIX, ENGINE_ROUTES, ENGINE_TOKEN_HEADER, fail, type CommandResult } from "../src/core/contract.ts";
import { secretPath } from "../src/core/secrets.ts";
import { createEngineHandler, type EngineApiDeps } from "../src/serve/api.ts";
import { fakeManagement, FAKE_KEY, FAKE_URL, LOGIN_PATH } from "./fake-management.ts";

// Storing a secret starts a real PowerShell process on Windows: over the 5 s default on a busy runner.
setDefaultTimeout(30_000);

type Data = Record<string, any>;

let home: string;
let ctx: Ctx;
let server: ReturnType<typeof fakeManagement>;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "dock-admin-"));
  ctx = makeCtx({ home });
  server = fakeManagement();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

/** One engine API request; the answer is the CommandResult envelope. */
async function api(method: string, path: string, body?: unknown): Promise<CommandResult<Data>> {
  const handler = createEngineHandler({ ctx, token: "ui", queue: {}, server: {}, fetch: server.fetch } as unknown as EngineApiDeps);
  const response = await handler(new Request(`http://engine${ENGINE_API_PREFIX}${path}`, { method, headers: { [ENGINE_TOKEN_HEADER]: "ui" }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return (await response.json()) as CommandResult<Data>;
}

const connect = () => api("POST", "/admin/connect", { url: `${FAKE_URL}/admin/gbrain`, key: FAKE_KEY });

async function cli(line: string, stdin = ""): Promise<CommandResult<Data>> {
  const args = parseArgs(line.split(" "));
  try {
    return (await adminCommand({ ...ctx, apply: args.flags.apply === true }, args, { fetch: server.fetch, stdin: async () => stdin })) as CommandResult<Data>;
  } catch (error) {
    // As the CLI's top level does.
    return fail("admin", error) as CommandResult<Data>;
  }
}

test("the address of the management page is read as the server's base address", () => {
  expect(managementAddress("https://host.test/admin/gbrain/")).toBe("https://host.test");
  expect(managementAddress("https://host.test/ops")).toBe("https://host.test/ops");
  expect(() => managementAddress("https://user:pw@host.test")).toThrow();
  expect(() => managementAddress("host.test")).toThrow();
});

describe("a normal install", () => {
  test("reports no admin mode and refuses every admin route without calling anything", async () => {
    expect((await api("GET", "/admin")).data).toEqual({ enabled: false, url: null });
    const routes = ENGINE_ROUTES.filter((route) => route.path.startsWith("/api/v1/admin/") && !/\/(dis)?connect$/.test(route.path));
    expect(routes.length).toBe(22);
    for (const route of routes) {
      const answer = await api(route.method, route.path.slice(ENGINE_API_PREFIX.length), route.method === "GET" ? undefined : {});
      expect([route.path, answer.code]).toEqual([route.path, "admin_off"]);
    }
    expect((await cli("admin server stop --apply")).code).toBe("admin_off");
    expect(server.state.calls).toEqual([]);
  });

  test("config --set cannot turn admin mode on past the key check", () => {
    expect(() => applyConfigPatch(ctx, { management: "http://other.test" })).toThrow("admin connect");
    expect(() => applyConfigPatch(ctx, { management: { url: "http://other.test" } })).toThrow("admin connect");
  });
});

describe("connecting", () => {
  test("a wrong key or a wrong address saves nothing", async () => {
    const wrongKey = await api("POST", "/admin/connect", { url: FAKE_URL, key: "nope" });
    expect(wrongKey.code).toBe("admin_key_rejected");
    const wrongAddress = await api("POST", "/admin/connect", { url: `${FAKE_URL}/elsewhere`, key: FAKE_KEY });
    expect(wrongAddress.code).toBe("admin_refused");
    expect(existsSync(secretPath(ctx, "admin-key"))).toBe(false);
    expect((await api("GET", "/admin")).data?.enabled).toBe(false);
  });

  test("the address goes to config.json, the key only to the secret store; disconnecting removes both", async () => {
    expect((await connect()).data).toEqual({ enabled: true, url: FAKE_URL });
    const config = readFileSync(join(ctx.stateDir, "config.json"), "utf8");
    expect(config).toContain(FAKE_URL);
    expect(config).not.toContain(FAKE_KEY);
    expect((await api("POST", "/admin/disconnect")).data?.enabled).toBe(false);
    expect((await api("GET", "/admin/server")).code).toBe("admin_off");
  });

  test("the CLI plans without --apply and reads the key from stdin", async () => {
    expect((await cli(`admin connect --url ${FAKE_URL} --key-stdin`, FAKE_KEY)).code).toBe("plan");
    expect(server.state.calls).toEqual([]);
    expect((await cli(`admin connect --url ${FAKE_URL} --key-stdin --apply`, `${FAKE_KEY}\n`)).data?.enabled).toBe(true);
  });
});

describe("connected", () => {
  beforeEach(async () => {
    await connect();
  });

  test("A and B: status, read-only configuration without any password, control, sign-in address and logs", async () => {
    expect((await api("GET", "/admin/server")).data).toEqual({ state: "running", running: true, healthy: true, version: "1.0.0", installedVersion: "1.1.0", restartPending: true, serviceName: "gbrain" });
    const config = await api("GET", "/admin/config");
    expect(config.data?.database).toEqual({ host: "db.test", port: 5432, name: "brain", user: "reader" });
    expect(config.data).toMatchObject({ engine: "postgres", embeddingModel: "test-embed", embeddingDimensions: 768, internalUrl: "http://internal.test:3131", adminTokenReady: true });
    expect(JSON.stringify(config)).not.toContain("never-shown");

    expect((await api("POST", "/admin/server/control", { action: "stop" })).data).toEqual({ summary: "stop done" });
    expect(server.state.running).toBe(false);
    expect((await api("POST", "/admin/server/control", { action: "delete" })).code).toBe("bad_request");
    expect((await api("POST", "/admin/server/dashboard")).data).toEqual({ url: `${FAKE_URL}${LOGIN_PATH}` });
    const logs = await api("GET", "/admin/server/logs?lines=50");
    expect(logs.data?.lines).toEqual(["started", "request with <secret>"]);
  });

  test("team stores: create, restart, logs; a half-finished one still hands over the new account", async () => {
    const created = await api("POST", "/admin/teams", { project: "demo" });
    expect(created.data).toMatchObject({ created: true, steps: { database: "created", service: "installed" } });
    expect(created.data?.writerConnectionUrl).toContain("demo_writer");
    expect((await api("GET", "/admin/teams")).data?.teams[0]).toMatchObject({ project: "demo", mcpServerName: "gbrain-demo", healthy: true });
    expect((await api("POST", "/admin/teams/restart", { project: "demo" })).data).toEqual({ summary: "demo restarted" });
    expect((await api("GET", "/admin/teams/logs?project=demo")).data).toEqual({ lines: ["demo up"] });
    expect((await api("POST", "/admin/teams/restart", { project: "../demo" })).code).toBe("bad_request");

    server.state.halfTeam = true;
    const half = await api("POST", "/admin/teams", { project: "other" });
    expect(half).toMatchObject({ ok: false, code: "admin_team_incomplete", data: { created: false, steps: { database: "created" } } });
    expect(half.data?.writerConnectionUrl).toContain("other_writer");
  });

  test("C: device tokens per store, read or read and write, shown once, revoked", async () => {
    const made = await api("POST", "/admin/tokens", { name: "laptop", scope: "read_write" });
    expect(made.data).toMatchObject({ name: "laptop", scopes: ["read", "write"], mcpServerName: "gbrain", isTeam: false });
    expect(made.data?.secret).toBeTruthy();
    expect((await api("POST", "/admin/tokens", { store: "demo", name: "mate" })).data).toMatchObject({ scopes: ["read"], isTeam: true });

    const list = await api("GET", "/admin/tokens");
    expect(list.data?.tokens.map((token: Data) => [token.name, token.active])).toEqual([["laptop", true]]);
    expect(JSON.stringify(list)).not.toContain("secret-of");
    const id = list.data?.tokens[0].id;
    expect((await api("POST", "/admin/tokens/revoke", { id })).data).toEqual({ revoked: id });
    expect((await api("GET", "/admin/tokens?store=personal")).data?.tokens[0].active).toBe(false);
    expect((await api("POST", "/admin/tokens", { name: "A b" })).code).toBe("bad_request");
    expect((await api("POST", "/admin/tokens/revoke", { id: ".." })).code).toBe("bad_request");
  });

  test("D: members and their keys; ending a member revokes all of them", async () => {
    const added = await api("POST", "/admin/members", { handle: "kim", displayName: "Kim", contact: "desk 1" });
    const memberId = added.data?.id;
    expect((await api("POST", "/admin/members/edit", { memberId, memo: "night shift" })).data).toMatchObject({ displayName: "Kim", contact: "desk 1", memo: "night shift" });

    const issued = await api("POST", "/admin/keys", { memberId, name: "kim-personal" });
    expect(issued.data).toMatchObject({ scopes: ["read"], hideAfterSeconds: null });
    await api("POST", "/admin/tokens", { name: "old-device", scope: "read" });
    const loose = (await api("GET", "/admin/keys/unrecorded?store=personal")).data?.tokens;
    expect(loose.map((token: Data) => token.name)).toEqual(["old-device"]);
    await api("POST", "/admin/keys/link", { memberId, tokenId: loose[0].id });

    const keys = (await api("GET", `/admin/keys?memberId=${memberId}`)).data?.keys;
    expect(keys.map((key: Data) => [key.name, key.canReveal])).toEqual([["kim-personal", true], ["old-device", false]]);
    const revealed = await api("POST", "/admin/keys/reveal", { keyId: keys[0].id, adminKey: FAKE_KEY });
    expect(revealed.data).toMatchObject({ secret: issued.data?.secret, hideAfterSeconds: 60 });
    expect((await api("POST", "/admin/keys/reveal", { keyId: keys[0].id })).code).toBe("bad_request");
    const mismatch = await api("POST", "/admin/keys/reveal", { keyId: keys[0].id, adminKey: "mistyped-key" });
    expect(mismatch.code).toBe("admin_refused");
    expect(mismatch.error?.message).not.toContain("mistyped-key");

    await api("POST", "/admin/keys/revoke", { keyId: keys[1].id });
    expect((await api("GET", `/admin/keys?memberId=${memberId}`)).data?.keys[1].revoked).toBe(true);
    expect((await api("POST", "/admin/members/end", { memberId })).data).toEqual({ revokedKeys: 1 });
    expect((await api("GET", "/admin/members")).data?.members[1]).toMatchObject({ active: false, activeKeyCount: 0 });
    expect((await api("POST", "/admin/members/end", { memberId: "1" })).code).toBe("admin_refused");
  });

  test("a refused action and a key that stopped working say so", async () => {
    server.state.refused = "POST /control/restart";
    const refused = await api("POST", "/admin/server/control", { action: "restart" });
    expect(refused).toMatchObject({ ok: false, code: "admin_refused", error: { hint: "try later" } });
    expect(refused.error?.message).toContain("not now [busy]");

    const real = server.fetch;
    server.fetch = async () => new Response("", { status: 403 });
    expect((await api("GET", "/admin/members")).code).toBe("admin_key_rejected");
    server.fetch = async () => new Response("<html>sign in</html>");
    expect((await api("GET", "/admin/server")).code).toBe("admin_unreachable");
    server.fetch = real;
  });

  test("the CLI only plans a change until --apply", async () => {
    await cli("admin member add --handle lee --display-name Lee --apply");
    await cli("admin key issue --member 2 --name lee-laptop --apply");
    server.state.calls.length = 0;

    for (const line of ["admin server stop", "admin token create --name laptop", "admin member end --member 2", "admin team create --project demo", "admin key revoke --id 2"]) {
      expect([line, (await cli(line)).code]).toEqual([line, "plan"]);
    }
    expect(server.state.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
    expect((await cli("admin member end --member 2")).data).toEqual({ memberId: "2", handle: "lee", keysToRevoke: 1 });

    expect((await cli("admin server")).data?.state).toBe("running");
    expect((await cli("admin server stop --apply")).data).toEqual({ summary: "stop done" });
    expect((await cli("admin member end --member 2 --apply")).data).toEqual({ revokedKeys: 1 });
    await cli("admin token create --name laptop --apply");
    const id = (await cli("admin token list")).data?.tokens.at(-1).id;
    expect((await cli(`admin token revoke --id ${id} --apply`)).data).toEqual({ revoked: id });
  });
});
