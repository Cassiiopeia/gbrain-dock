import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { connectBrain, searchBrains } from "../src/brains/brains.ts";
import { acceptInvite, parseInvite } from "../src/brains/invite.ts";
import { parseArgs } from "../src/cli.ts";
import { teamCommand } from "../src/commands/team.ts";
import { loadConfig } from "../src/core/config.ts";
import { getSecret } from "../src/core/secrets.ts";
import type { FetchLike } from "../src/serve/probes.ts";
import { jsonResponse, tempCtx } from "./engine-helpers.ts";

// Storing a secret starts a real PowerShell process: 4-5 s per test on a quiet PC, over the 5 s default on a busy one.
setDefaultTimeout(30_000);

const ADMIN = "admin-token-only-on-the-managing-pc";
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

/** Every file under a folder except the secret store. */
function plainFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "secrets" ? [] : plainFiles(path);
    return [readFileSync(path, "utf8")];
  });
}

test("a manager writes an invite, another home joins with it, and a revoked one says why", async () => {
  const server = teamServer();
  const manager = ctxFor(true);
  await connectBrain(manager, { name: "Team", url: "http://team.test", key: "owner-key-0000", adminKey: ADMIN }, server.fetch);

  const out = join(manager.home, "invite.json");
  const argv = ["team", "invite", "create", "--id", "team", "--person", "teammate laptop", "--out", out];
  const created = await teamCommand(manager, parseArgs(argv), { fetch: server.fetch });
  expect(created.code).toBe("applied");
  const text = readFileSync(out, "utf8");
  const invite = parseInvite(text);
  expect(Object.keys(JSON.parse(text)).sort()).toEqual(["key", "kind", "name", "url", "version"]);
  expect(text).not.toContain(ADMIN);
  expect(JSON.stringify(created)).not.toContain(invite.key);
  await expect(teamCommand(manager, parseArgs(argv), { fetch: server.fetch })).rejects.toThrow("already exists");

  const member = ctxFor(true);
  const plan = await teamCommand({ ...member, apply: false }, parseArgs(["team", "invite", "accept", "--file", out]), { fetch: server.fetch });
  expect(plan.data).toEqual({ name: "Team", url: "http://team.test/mcp" });
  const joined = await teamCommand(member, parseArgs(["team", "invite", "accept", "--file", out, "--device", "desk"]), { fetch: server.fetch });
  expect(joined.data).toMatchObject({ id: "team", hasKey: true, hasAdminKey: false, device: "desk" });
  expect(JSON.stringify(joined)).not.toContain(invite.key);
  expect(loadConfig(member.stateDir).teamBrains[0].device).toBe("desk");
  expect(await getSecret(member, "brain-team-key")).toBe(invite.key);
  expect(plainFiles(member.stateDir).join("\n")).not.toContain(invite.key);
  expect((await searchBrains(member, "hello", ["team"], server.fetch)).failed).toEqual([]);

  server.active.delete((created.data as { keyId: string }).keyId);
  const late = ctxFor(true);
  await expect(acceptInvite(late, text, { fetch: server.fetch })).rejects.toMatchObject({ code: "invite_refused" });
  expect(loadConfig(late.stateDir).teamBrains).toEqual([]);
  expect(existsSync(join(late.stateDir, "secrets", "brain-team-key.dpapi"))).toBe(false);
});

test("a file that is not an invite is refused with a reason that never quotes it", () => {
  const good = { kind: "gbrain-dock-invite", version: 1, name: "Team", url: "https://brain.example.com", key: "k-secret-value" };
  expect(parseInvite(`﻿${JSON.stringify(good)}`).url).toBe("https://brain.example.com/mcp");
  const cases: [unknown, string][] = [
    ["", "not a team invite"],
    ['{"key": "k-secret-value"', "not a team invite"],
    [JSON.stringify({ ...good, kind: "other" }), "not a team invite"],
    [JSON.stringify({ ...good, version: 2 }), "different version"],
    [JSON.stringify({ ...good, key: "" }), "incomplete"],
    [JSON.stringify({ ...good, url: "ftp://x" }), "http(s)"],
  ];
  for (const [text, reason] of cases) {
    try {
      parseInvite(text);
      throw new Error("accepted");
    } catch (error) {
      expect((error as Error).message).toContain(reason);
      expect((error as Error).message).not.toContain("k-secret-value");
    }
  }
});
