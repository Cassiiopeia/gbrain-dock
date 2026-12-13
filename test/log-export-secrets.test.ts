import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { exportLogs } from "../src/logs/export.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Every entry of the zip as text (local file headers: stored or deflated). */
function unzipText(path: string): string {
  const bytes = Buffer.from(require("node:fs").readFileSync(path));
  let out = "";
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50; ) {
    const method = bytes.readUInt16LE(at + 8);
    const size = bytes.readUInt32LE(at + 18);
    const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    const data = bytes.subarray(start, start + size);
    out += (method === 8 ? inflateRawSync(data) : data).toString("utf8");
    at = start + size;
  }
  return out;
}

// Made-up values in the shapes a real log or settings file holds them.
const PLANTED = ["pg-pass-0001", "json-pass-0002", "json-token-0003", "bearer0004abcdef0004", "env-pass-0005", "stored-secret-0006", "query-key-0007", "redis-pass-0008", "quoted pass 0009", "pass 0009"];
const LINES = [
  "connect postgres://reader:pg-pass-0001@db.test:5432/brain failed",
  'body {"password":"json-pass-0002","user":"reader"}',
  "reply { 'access_token' : 'json-token-0003' }",
  "Authorization: Bearer bearer0004abcdef0004",
  "PGPASSWORD=env-pass-0005 psql",
  "the key is stored-secret-0006",
  "GET https://x.test/a?api_key=query-key-0007",
  "cache redis://:redis-pass-0008@cache.test:6379",
  'password: "quoted pass 0009"',
  "at /Users/someone/project/file.ts",
];

test("no planted secret or user folder is left in the exported zip", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "dock-export-"));
  dirs.push(stateDir);
  mkdirSync(join(stateDir, "logs"));
  const log = LINES.map((line) => `2026-12-14T00:00:00.000Z ERROR [test] ${line}`).join("\n");
  writeFileSync(join(stateDir, "logs", "gbrain-dock.log"), `${log}\n`);
  writeFileSync(join(stateDir, "logs", "old-tool.log"), `${log}\n`);
  writeFileSync(join(stateDir, "config.json"), JSON.stringify({ databaseUrl: "postgres://reader:pg-pass-0001@db.test/brain" }));
  const { path } = await exportLogs({ stateDir, home: "/Users/someone", installDir: "/opt/dock" }, { diagnostics: async () => ({ lastError: LINES[1] }), secrets: async () => ["stored-secret-0006"] });
  const text = unzipText(path);
  expect(text).toContain("db.test");
  expect([...PLANTED, "/Users/someone"].filter((value) => text.includes(value))).toEqual([]);
});
