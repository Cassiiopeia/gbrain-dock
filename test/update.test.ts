import { platformFor } from "../src/core/platform.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { compareSemver, feedUrl, DEFAULT_UPDATE_SOURCE, queueState } from "../src/core/update.ts";
import { updateCommand } from "../src/commands/update.ts";
import { fail } from "../src/core/contract.ts";

const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

// One fake registry for every test: /<name>/latest.json and /<name>/gbrain-dock.exe, set per test.
const files = new Map<string, { body: string; headers?: Record<string, string>; status?: number }>();
const seenTokens: Record<string, string | null> = {};
const feedServer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const path = new URL(req.url).pathname;
    seenTokens[path] = req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? null;
    const f = files.get(path);
    if (!f) return new Response("not found", { status: 404 });
    return new Response(f.body, { status: f.status ?? 200, headers: f.headers });
  },
});
// A second origin, to check the token never leaves the feed's origin on a redirect.
const otherServer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const path = new URL(req.url).pathname;
    seenTokens[`other:${path}`] = req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? null;
    const f = files.get(`other:${path}`);
    return f ? new Response(f.body) : new Response("not found", { status: 404 });
  },
});
afterAll(() => {
  feedServer.stop(true);
  otherServer.stop(true);
});
const base = `http://127.0.0.1:${feedServer.port}`;

let n = 0;
function publish(version: string, payload: string, opts: { sha?: string } = {}) {
  const name = `/r${++n}`;
  files.set(`${name}/gbrain-dock.exe`, { body: payload });
  files.set(`${name}/latest.json`, {
    body: JSON.stringify({ version, url: `${base}${name}/gbrain-dock.exe`, sha256: opts.sha ?? sha(payload), channel: "stable", publishedAt: "2026-12-01T00:00:00Z" }),
    headers: { "content-type": "application/json" },
  });
  return `${base}${name}/latest.json`;
}

function home(opts: { exe?: string; marker?: object; config?: object } = {}) {
  const h = mkdtempSync(join(tmpdir(), "gbrain-dock-update-"));
  const installDir = makeCtx({ home: h }).installDir;
  mkdirSync(installDir, { recursive: true });
  if (opts.exe !== undefined) writeFileSync(join(installDir, "gbrain-dock.exe"), opts.exe);
  if (opts.marker) writeFileSync(join(installDir, "gbrain-dock.release.json"), JSON.stringify(opts.marker));
  if (opts.config) {
    mkdirSync(join(h, ".gbrain-dock"), { recursive: true });
    writeFileSync(join(h, ".gbrain-dock", "config.json"), JSON.stringify(opts.config));
  }
  return { h, installDir };
}

// Same error handling as cli.ts: a thrown DockError becomes a fail() envelope.
const run = (h: string, apply: boolean, flags: Record<string, string | boolean>, current: string) =>
  // The in-place swap is Windows behaviour (other platforms answer manual_update), so these tests name that platform.
  updateCommand(makeCtx({ home: h, apply }), { flags }, { currentVersion: current, platform: platformFor("win32") } as Parameters<typeof updateCommand>[2]).catch((e) => fail("update", e));

describe("semver", () => {
  test("ordering", () => {
    expect(compareSemver("0.2.0", "0.1.9")).toBe(1);
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
    expect(compareSemver("0.1.0-dev", "0.1.0")).toBe(-1);
    expect(compareSemver("1.0.0-alpha.2", "1.0.0-alpha.10")).toBe(-1);
    expect(compareSemver("v1.10.0", "1.9.0")).toBe(1);
  });
  test("queue state ignores the self_update job", () => {
    const job = (kind: any, state: any) => ({ id: "1", kind, label: kind, state, createdAt: "", finishedAt: null, detail: null });
    expect(queueState(null).state).toBe("none");
    expect(queueState({ running: job("self_update", "running"), queued: [], recent: [] }).state).toBe("idle");
    expect(queueState({ running: null, queued: [job("import", "queued")], recent: [] }).state).toBe("busy");
  });
});

describe("gbrain-dock update", () => {
  test("default source and config override", () => {
    const { h } = home();
    expect(feedUrl(makeCtx({ home: h }))).toBe(DEFAULT_UPDATE_SOURCE);
    const { h: h2 } = home({ config: { update: { source: "https://example.invalid/pkg/latest" } } });
    expect(feedUrl(makeCtx({ home: h2 }))).toBe("https://example.invalid/pkg/latest/latest.json");
  });

  test("plan without --apply writes nothing", async () => {
    const { h, installDir } = home({ exe: "OLD" });
    const src = publish("0.2.0", "NEW");
    const r = await run(h, false, { source: src }, "0.1.0");
    expect(r.ok).toBe(true);
    expect(r.code).toBe("plan");
    expect((r.data as any).action).toBe("update");
    expect((r.data as any).queue.state).toBe("none");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("OLD");
    expect(readdirSync(installDir)).toEqual(["gbrain-dock.exe"]);

    const same = await run(h, false, { source: src }, "0.2.0");
    expect(same.code).toBe("up_to_date");
  });

  test("apply installs, keeps exactly one previous version, and rolls back", async () => {
    const { h, installDir } = home({ exe: "V1" });
    const r1 = await run(h, true, { source: publish("0.2.0", "V2") }, "0.1.0");
    expect(r1.code).toBe("applied");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V2");
    expect(readFileSync(join(installDir, "gbrain-dock.old.exe"), "utf8")).toBe("V1");
    const marker1 = JSON.parse(readFileSync(join(installDir, "gbrain-dock.release.json"), "utf8"));
    expect(marker1.version).toBe("0.2.0");
    expect(marker1.previous.version).toBe("0.1.0");

    const r2 = await run(h, true, { source: publish("0.3.0", "V3") }, "0.2.0");
    expect(r2.code).toBe("applied");
    expect(readdirSync(installDir).sort()).toEqual(["gbrain-dock.exe", "gbrain-dock.old.exe", "gbrain-dock.release.json"]);
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V3");
    expect(readFileSync(join(installDir, "gbrain-dock.old.exe"), "utf8")).toBe("V2");

    const plan = await run(h, false, { rollback: true }, "0.3.0");
    expect((plan.data as any).action).toBe("rollback");
    const rb = await run(h, true, { rollback: true }, "0.3.0");
    expect(rb.code).toBe("rolled_back");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V2");
    expect(readFileSync(join(installDir, "gbrain-dock.old.exe"), "utf8")).toBe("V3");
    const marker = JSON.parse(readFileSync(join(installDir, "gbrain-dock.release.json"), "utf8"));
    expect(marker.version).toBe("0.2.0");
    expect(marker.previous.version).toBe("0.3.0");
  });

  test("rollback without a previous version is refused", async () => {
    const { h } = home({ exe: "V1" });
    const r = await run(h, true, { rollback: true }, "0.1.0");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("no_previous_version");
  });

  test("sha256 mismatch is refused and leaves gbrain-dock.exe untouched", async () => {
    const { h, installDir } = home({ exe: "V1" });
    const r = await run(h, true, { source: publish("0.2.0", "TAMPERED", { sha: sha("EXPECTED") }) }, "0.1.0");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("sha256_mismatch");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V1");
    expect(readdirSync(installDir)).toEqual(["gbrain-dock.exe"]);
  });

  test("downgrade is refused", async () => {
    const { h, installDir } = home({ exe: "V5" });
    const src = publish("0.4.0", "V4");
    const plan = await run(h, false, { source: src }, "0.5.0");
    expect(plan.ok).toBe(true);
    expect(plan.code).toBe("downgrade_refused");
    const r = await run(h, true, { source: src }, "0.5.0");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("downgrade_refused");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V5");
  });

  test("busy maintenance queue of a running supervisor blocks the update", async () => {
    let snapshot: any = { running: { id: "1", kind: "import", label: "import docs", state: "running", createdAt: "", finishedAt: null, detail: null }, queued: [], recent: [] };
    const sup = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        if (req.headers.get("X-GBRAIN-DOCK-Token") !== "ui-tok") return new Response("{}", { status: 401 });
        return Response.json({ ok: true, command: "serve", code: "status", apply: false, data: snapshot, contract_version: 1 });
      },
    });
    try {
      const { h, installDir } = home({ exe: "V1", config: { uiPort: sup.port } });
      mkdirSync(join(h, ".gbrain-dock", "run"), { recursive: true });
      writeFileSync(join(h, ".gbrain-dock", "run", "ui-token"), "ui-tok\n");
      const src = publish("0.2.0", "V2");
      const busy = await run(h, true, { source: src, local: true }, "0.1.0");
      expect(busy.code).toBe("queue_busy");
      expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V1");
      snapshot = { running: null, queued: [], recent: [] };
      const idle = await run(h, true, { source: src, local: true }, "0.1.0");
      expect(idle.code).toBe("applied");
      expect(idle.next).toContain("restart");
    } finally {
      sup.stop(true);
    }
  });

  test("update-token goes to the feed origin only", async () => {
    const { h, installDir } = home({ exe: "V1" });
    mkdirSync(join(h, ".gbrain-dock", "secrets"), { recursive: true });
    writeFileSync(join(h, ".gbrain-dock", "secrets", "update-token.dpapi"), "plain:tok-abc");
    files.set("other:/blob/gbrain-dock.exe", { body: "V2" });
    files.set("/redir/gbrain-dock.exe", { body: "", status: 302, headers: { location: `http://127.0.0.1:${otherServer.port}/blob/gbrain-dock.exe` } });
    files.set("/redir/latest.json", { body: JSON.stringify({ version: "0.2.0", url: `${base}/redir/gbrain-dock.exe`, sha256: sha("V2") }) });
    const r = await run(h, true, { source: `${base}/redir/latest.json` }, "0.1.0");
    expect(r.code).toBe("applied");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V2");
    expect(seenTokens["/redir/latest.json"]).toBe("tok-abc");
    expect(seenTokens["/redir/gbrain-dock.exe"]).toBe("tok-abc");
    expect(seenTokens["other:/blob/gbrain-dock.exe"]).toBeNull();
  });

  test("unreachable feed and invalid feed are reported", async () => {
    const { h } = home();
    const missing = await run(h, false, { source: `${base}/nothing/latest.json` }, "0.1.0");
    expect(missing.code).toBe("feed_unreachable");
    files.set("/bad/latest.json", { body: JSON.stringify({ version: "x", url: "u", sha256: "1" }) });
    const bad = await run(h, false, { source: `${base}/bad/latest.json` }, "0.1.0");
    expect(bad.code).toBe("feed_invalid");
    expect(existsSync(join(h, "AppData", "Local", "gbrain-dock", "gbrain-dock.new.exe"))).toBe(false);
  });
});
