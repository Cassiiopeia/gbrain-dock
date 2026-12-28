import { platformFor } from "../src/core/platform.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { updateCommand } from "../src/commands/update.ts";
import { fail } from "../src/core/contract.ts";
import { signedText } from "../src/core/update-signature.ts";

const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

// A release key made for this run; the local feed is http, which only code can allow.
const releaseKey = generateKeyPairSync("ed25519");
const trust = { keys: [releaseKey.publicKey.export({ format: "der", type: "spki" }).toString("base64")], isHttpAllowed: true };
const signature = (version: string, payload: string) => sign(null, signedText(version, "win32-x64", sha(payload)), releaseKey.privateKey).toString("base64");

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
    body: JSON.stringify({ version, url: `${base}${name}/gbrain-dock.exe`, sha256: opts.sha ?? sha(payload), signature: signature(version, payload), channel: "stable", publishedAt: "2026-12-01T00:00:00Z" }),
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
  updateCommand(makeCtx({ home: h, apply }), { flags }, { currentVersion: current, platform: platformFor("win32"), trust } as Parameters<typeof updateCommand>[2]).catch((e) => fail("update", e));

describe("gbrain-dock update", () => {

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

  test("sha256 mismatch is refused and leaves gbrain-dock.exe untouched", async () => {
    const { h, installDir } = home({ exe: "V1" });
    const r = await run(h, true, { source: publish("0.2.0", "TAMPERED", { sha: sha("EXPECTED") }) }, "0.1.0");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("sha256_mismatch");
    expect(readFileSync(join(installDir, "gbrain-dock.exe"), "utf8")).toBe("V1");
    expect(readdirSync(installDir)).toEqual(["gbrain-dock.exe"]);
  });

});
