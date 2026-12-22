// Secrets in new lines of gbrain-dock.log: database and cache URLs, JSON fields (also escaped inside a JSON string) and
// quoted values with a space are masked when the line is written, not only when the logs are exported.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeAppLog } from "../src/core/app-log.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Made-up values; each line holds one shape and what must stay readable around it.
const CASES = [
  { line: "connect postgres://reader:pg-pass-0001@db.test:5432/brain failed", secret: "pg-pass-0001", kept: "postgres://<secret>@db.test:5432/brain" },
  { line: "connect postgresql://reader:pg-pass-0011@db.test/brain", secret: "pg-pass-0011", kept: "@db.test/brain" },
  { line: "cache redis://:redis-pass-0002@cache.test:6379", secret: "redis-pass-0002", kept: "redis://<secret>@cache.test:6379" },
  { line: "mongo mongodb+srv://app:mongo-pass-0003@cluster.test/db", secret: "mongo-pass-0003", kept: "@cluster.test/db" },
  { line: 'body {"password":"json-pass-0004","user":"reader"}', secret: "json-pass-0004", kept: '"user":"reader"' },
  { line: 'body {"access_token": "json-token-0005"}', secret: "json-token-0005", kept: '"access_token"' },
  { line: "reply { 'access_token' : 'json-token-0006' }", secret: "json-token-0006", kept: "access_token" },
  { line: 'error "{\\"password\\":\\"escaped-pass-0007\\",\\"user\\":\\"reader\\"}"', secret: "escaped-pass-0007", kept: "reader" },
  { line: 'password: "quoted pass 0008"', secret: "pass 0008", kept: "password" },
  { line: "password='quoted pass 0009' next", secret: "pass 0009", kept: "next" },
  { line: "push with github_pat_fake0010fake0010fake0010 failed", secret: "fake0010fake0010fake0010", kept: "failed" },
  { line: "push with ghp_fake0012fake0012 failed", secret: "fake0012fake0012", kept: "failed" },
  { line: "push with gho_fake0013fake0013 failed", secret: "fake0013fake0013", kept: "failed" },
  { line: "push with ghs_fake0014fake0014 failed", secret: "fake0014fake0014", kept: "failed" },
  { line: "push with ghu_fake0015fake0015 failed", secret: "fake0015fake0015", kept: "failed" },
  { line: "push with ghr_fake0016fake0016 failed", secret: "fake0016fake0016", kept: "failed" },
] as const;

test("gbrain-dock.log never holds the planted secrets in newly written lines", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "dock-applog-"));
  dirs.push(stateDir);
  const log = makeAppLog({ stateDir }, () => [], () => new Date("2026-12-14T00:00:00.000Z"));
  for (const { line } of CASES) log.error("test", line);
  log.warn("test", CASES.map(({ line }) => line).join("\n"));
  const text = readFileSync(log.path, "utf8");
  expect(text.split("\n").filter(Boolean)).toHaveLength(CASES.length * 2);
  expect(CASES.filter(({ secret }) => text.includes(secret)).map(({ secret }) => secret)).toEqual([]);
  expect(text).toContain("db.test");
});
