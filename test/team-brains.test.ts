import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAccess, replaceKey } from "../src/brains/admin.ts";
import { mcpAddress } from "../src/brains/brains.ts";
import { loadConfig } from "../src/core/config.ts";
import type { Ctx } from "../src/core/context.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { setSecret } from "../src/core/secrets.ts";

// Storing a secret starts a real PowerShell process: 4-5 s per test on a quiet PC, over the 5 s default on a busy one.
setDefaultTimeout(30_000);

test("a team server address gets /mcp when it names no path, and never carries a password", () => {
  expect(mcpAddress("https://brain.example.com/")).toBe("https://brain.example.com/mcp");
  expect(mcpAddress("http://10.0.0.5:3131/mcp")).toBe("http://10.0.0.5:3131/mcp");
  expect(() => mcpAddress("https://user:pass@brain.example.com")).toThrow();
  expect(() => mcpAddress("postgres://brain.example.com")).toThrow();
});

test("new permissions are a new key: it is issued before the old one is revoked, and a refusal keeps the old one", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "dock-team-"));
  try {
    writeJsonAtomic(join(stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled: true }] });
    const ctx = { stateDir, config: loadConfig(stateDir) } as unknown as Ctx;
    await setSecret(ctx, "brain-team-admin", "admin-token");
    let refuse = false;
    const calls: string[] = [];
    const server = async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path === "/admin/login") return new Response("{}", { headers: { "set-cookie": "gbrain_admin=s; Path=/" } });
      expect((init?.headers as Record<string, string>).cookie).toBe("gbrain_admin=s");
      if (path === "/admin/api/sources") return Response.json([{ id: "common", name: "Common" }]);
      if (init?.method !== "POST") return Response.json([{ id: "1", name: "kim", status: "active", scopes: ["read", "write"], sources: ["app", "common"] }, { id: "0", status: "revoked" }]);
      if (refuse) return Response.json({ message: "unknown source" }, { status: 400 });
      return Response.json(path.endsWith("/revoke") ? {} : { id: "2", token: "once" });
    };

    expect((await readAccess(ctx, "team", server)).keys).toEqual([{ id: "1", name: "kim", projects: ["app", "common"], write: "app", lastUsedAt: null }]);

    calls.length = 0;
    expect(await replaceKey(ctx, "team", "1", { name: "kim", read: ["common"], write: null }, server)).toEqual({ id: "2", key: "once" });
    expect(calls).toEqual(["/admin/login", "/admin/api/api-keys", "/admin/api/api-keys/revoke"]);

    refuse = true;
    calls.length = 0;
    await expect(replaceKey(ctx, "team", "1", { name: "kim", read: ["nope"], write: null }, server)).rejects.toThrow("unknown source");
    expect(calls).not.toContain("/admin/api/api-keys/revoke");
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
