import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { planAutostart, applyAutostart } from "../src/core/autostart.ts";
import { ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import { hasSecret } from "../src/core/secrets.ts";
import { configCommand } from "../src/commands/config.ts";
import { parseAuthToken, setupCommand } from "../src/commands/setup.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import type { ProcessOps } from "../src/serve/proc.ts";
import { readServerPid, writeServerPid } from "../src/serve/runtime.ts";
import { serveCommand } from "../src/commands/serve.ts";
import { fakeFetch, fakeGbrain, tempCtx } from "./engine-helpers.ts";

// Storing a secret starts a real PowerShell process: 4-5 s per test on a quiet PC, over the 5 s default on a busy one.
setDefaultTimeout(30_000);

/** Port checks for setup that see every port free (no real sockets). */
const FREE_PORTS = { inUse: async () => false, freePort: async () => null };
const args = (flags: Record<string, string | boolean> = {}) => ({ command: "x", positionals: [], flags });

describe("config command", () => {
  test("plan, apply and validation of --set", async () => {
    const ctx = tempCtx();
    const plan = await configCommand(ctx, args({ set: "uiPort=3195" }));
    expect(plan.code).toBe("plan");
    await expect(configCommand(ctx, args({ set: "nope.key=1" }))).rejects.toThrow("unknown config key");
    await expect(configCommand(ctx, args({ set: "port=abc" }))).rejects.toThrow("number");
    const applied = await configCommand({ ...ctx, apply: true }, args({ set: "uiPort=3195" }));
    expect(applied.code).toBe("applied");
    expect(JSON.parse(readFileSync(join(ctx.stateDir, "config.json"), "utf8")).uiPort).toBe(3195);
  });
});

describe("setup command", () => {
  test("refuses an API key on argv", async () => {
    await expect(setupCommand(tempCtx(), args({ "api-key": "sk-abc" }), { engine: null })).rejects.toThrow("never taken from the command line");
  });

  test("apply runs init, AI settings and token issuance; the token never appears in output", async () => {
    const ctx = tempCtx({ apply: true });
    const brain = join(ctx.gbrainHome, ".gbrain");
    const TOKEN = "gbrain_tok_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
    const gbrain = fakeGbrain((a) => {
      if (a[0] === "init") {
        mkdirSync(join(brain, "brain.pglite"), { recursive: true });
        writeFileSync(join(brain, "config.json"), JSON.stringify({ engine: "pglite", database_path: join(brain, "brain.pglite"), embedding_model: "ollama:embeddinggemma", embedding_dimensions: 768 }));
        return {};
      }
      if (a[0] === "auth" && a[1] === "list") return { json: [] };
      if (a[0] === "auth" && a[1] === "create") return { stdout: `Token created for "x":\n\n  ${TOKEN}\n\nSave this token` };
      return {};
    });
    const keyFile = join(ctx.home, "key.txt");
    writeFileSync(keyFile, "sk-company-key-1234567890\n");
    const r = await setupCommand(ctx, args({ "api-key-file": keyFile }), { gbrain, engine: null, fetch: fakeFetch({}), ports: FREE_PORTS });
    const text = JSON.stringify(r);
    expect(r.code).toBe("applied");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("sk-company-key");
    expect(gbrain.calls.map((c) => c.slice(0, 2).join(" "))).toEqual(["init --pglite", "auth list", "auth create"]);
    const cfg = JSON.parse(readFileSync(join(brain, "config.json"), "utf8"));
    expect(cfg.chat_model).toBe("openai:test-model");
    expect(cfg.provider_base_urls.openai).toBe("http://ai.test/v1");
    expect(hasSecret(ctx, "mcp-token") && hasSecret(ctx, "api-key")).toBe(true);
  }, 30_000);

  test("brain steps are refused while an unsupervised server holds the port", async () => {
    const ctx = tempCtx({ apply: true });
    const gbrain = fakeGbrain(() => ({}));
    const fetch = fakeFetch({ "http://127.0.0.1:3131/health": () => new Response('{"status":"ok"}') });
    const r = await setupCommand(ctx, args(), { gbrain, engine: null, fetch, ports: FREE_PORTS });
    expect(r.code).toBe("partial");
    expect(gbrain.calls.length).toBe(0);
  });

  test("parseAuthToken", () => {
    expect(parseAuthToken('Token created for "a":\n\n  abcdefghijklmnopqrstuvwxyz\n\nSave this token')).toBe("abcdefghijklmnopqrstuvwxyz");
    expect(parseAuthToken("nothing here")).toBeNull();
  });

  test("parseAuthToken reads the token from gbrain 0.60 auth create output", () => {
    const tok = "gbrain_" + "0123456789abcdef".repeat(4);
    const out = [
      'Token created for "gbrain-dock" (takes_holders=["world"], scopes=full access (grandfathered — pass --scopes read,write to narrow)):',
      "",
      `  ${tok}`,
      "",
      "Save this token — it will not be shown again.",
      'Revoke with: gbrain auth revoke "gbrain-dock" (or gbrain auth revoke --id <id> from auth list)',
      'Change its grants: gbrain auth rescope --token "gbrain-dock" --takes-holders world,garry (or --sources, --operations)',
      "",
    ].join("\r\n");
    expect(parseAuthToken(out)).toBe(tok);
  });
});

describe("serve --stop", () => {
  const orphanSetup = (cmdline: string) => {
    const ctx = tempCtx({ config: { port: 3197 } });
    writeServerPid(ctx, { pid: 4242, port: 3197, startedAt: new Date().toISOString() });
    const alive = new Set([4242]);
    const killed: number[] = [];
    const proc: ProcessOps = {
      isAlive: (pid) => alive.has(pid),
      commandLine: async () => cmdline,
      killTree: async (pid) => {
        killed.push(pid);
        alive.delete(pid);
      },
    };
    return { ctx, proc, killed };
  };

  test("without a live supervisor it stops the gbrain server named by the pid file", async () => {
    const h = orphanSetup("C:/bun/bun.exe C:/g/src/cli.ts serve --http --port 3197 --bind 127.0.0.1");
    const r = await serveCommand(h.ctx, args({ stop: true }), { server: { proc: h.proc } });
    expect(r.code).toBe("stopped");
    expect(h.killed).toEqual([4242]);
    expect(readServerPid(h.ctx)).toBeNull();
  });

  test("a pid file naming another program is cleared without killing it", async () => {
    const h = orphanSetup("C:/Windows/notepad.exe");
    const r = await serveCommand(h.ctx, args({ stop: true }), { server: { proc: h.proc } });
    expect(r.code).toBe("not_running");
    expect(h.killed).toEqual([]);
  });
});

describe("autostart", () => {
  test("isolated runs plan without reading the registry and refuse to apply", async () => {
    const ctx = tempCtx();
    let called = false;
    const plan = await planAutostart(ctx, true, async () => ((called = true), { code: 0, stdout: "" }));
    expect(called).toBe(false);
    expect(plan.change).toBe("set");
    await expect(applyAutostart(ctx, plan)).rejects.toThrow("isolated");
  });
});

describe("engine API", () => {
  const make = () => {
    const ctx = tempCtx();
    const queue = new MaintenanceQueue(null);
    const handler = createEngineHandler({
      ctx,
      token: "t0k",
      queue,
      server: { snapshot: () => ({ state: "running", pid: 1, port: 3197, version: "v", lastError: null }) },
      fetch: fakeFetch({}),
      loadUpdate: async () => null,
    });
    const call = (method: string, path: string, token: string | null = "t0k", body?: unknown) =>
      handler(new Request(`http://127.0.0.1/api/v1${path}`, { method, headers: token ? { [ENGINE_TOKEN_HEADER]: token } : {}, body: body ? JSON.stringify(body) : undefined }));
    return { ctx, queue, call };
  };

  test("token is required", async () => {
    const { call } = make();
    expect((await call("GET", "/status", null)).status).toBe(401);
    expect((await call("GET", "/status", "wrong")).status).toBe(401);
    const ok = await call("GET", "/status");
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.server.state).toBe("running");
  });

  test("saving the API key before a brain exists stores it without queueing a restart", async () => {
    const { call, queue } = make();
    const r = await (await call("PUT", "/secrets/api-key", "t0k", { value: "sk-test-value-123" })).json();
    expect(r.data.stored).toBe(true);
    expect(r.data.job).toBeNull();
    expect(queue.snapshot().running).toBeNull();
    expect(JSON.stringify(r)).not.toContain("sk-test-value-123");
  });

  test("restart, queue, update and config routes", async () => {
    const { call, queue } = make();
    const job = await (await call("POST", "/server/restart")).json();
    expect(job.data.kind).toBe("restart");
    await queue.idle();
    const q = await (await call("GET", "/queue")).json();
    expect(q.data.recent[0].id).toBe(job.data.id);
    expect((await (await call("GET", "/update")).json()).code).toBe("not_implemented");
    expect((await call("PUT", "/config", "t0k", { nope: 1 })).status).toBe(400);
    const put = await (await call("PUT", "/config", "t0k", { recall: { limit: 7 } })).json();
    expect(put.data.recall.limit).toBe(7);
    expect((await call("GET", "/missing")).status).toBe(404);
  });
});

describe("gbrain-dock secret", () => {
  test("stores a secret from stdin only with --apply and never echoes it", async () => {
    const { secretCommand } = await import("../src/commands/secret.ts");
    const { getSecret } = await import("../src/core/secrets.ts");
    const plan = await secretCommand(tempCtx(), { command: "secret", positionals: ["set", "mcp-token"], flags: { stdin: true } });
    expect(plan.code).toBe("plan");
    const ctx = tempCtx({ apply: true });
    const done = await secretCommand(ctx, { command: "secret", positionals: ["set", "mcp-token"], flags: { stdin: true } }, { stdin: async () => "gbrain_abc123" });
    expect(done.code).toBe("applied");
    expect(JSON.stringify(done)).not.toContain("gbrain_abc123");
    expect(await getSecret(ctx, "mcp-token")).toBe("gbrain_abc123");
    await expect(secretCommand(ctx, { command: "secret", positionals: ["set", "mcp-token"], flags: {} })).rejects.toThrow("stdin");
  });
});
