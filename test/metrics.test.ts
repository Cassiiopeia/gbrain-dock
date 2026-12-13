import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateConfigValue } from "../src/commands/config.ts";
import { DEFAULT_CONFIG } from "../src/core/config.ts";
import { makeCtx } from "../src/core/context.ts";
import { setSecret } from "../src/core/secrets.ts";
import type { MetricSample } from "../src/core/contract-metrics.ts";
import { recordSearch, takeSample } from "../src/metrics/collect.ts";
import { addSample, metricsView, readSamples, warningsOf } from "../src/metrics/store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => (dirs.push(mkdtempSync(join(tmpdir(), "dock-metrics-"))), dirs.at(-1)!);

const sample = (over: Partial<MetricSample> = {}): MetricSample => ({ at: "2026-12-14T00:00:00.000Z", serverMs: 10, brainBytes: 2 * 1024 ** 3, pages: 5, pendingEmbeddings: 0, pendingSummaries: 3, searches: 0, searchMs: null, ...over });
const off = { serverMs: 0, searchMs: 0, brainGb: 0, pendingSummaries: 0 };

test("a warning needs a limit that is on and passed", () => {
  expect(warningsOf([sample({ serverMs: 9999 })], off)).toEqual([]);
  expect(warningsOf([sample()], { ...off, serverMs: 10, pendingSummaries: 3 })).toEqual([]);
  expect(warningsOf([sample()], { ...off, serverMs: 9, brainGb: 1 }).map((warning) => warning.metric)).toEqual(["serverMs", "brainGb"]);
  // The latest search time counts, even when newer samples had no search.
  expect(warningsOf([sample({ searchMs: 800 }), sample()], { ...off, searchMs: 500 })).toEqual([{ metric: "searchMs", value: 800, limit: 500 }]);
  expect(warningsOf([], DEFAULT_CONFIG.metrics.warn)).toEqual([]);
});

test("old samples are dropped and a long history is thinned", () => {
  const stateDir = folder();
  addSample(stateDir, sample({ at: "2026-11-01T00:00:00.000Z" }), 30);
  addSample(stateDir, sample(), 30);
  expect(readSamples(stateDir).map((entry) => entry.at)).toEqual(["2026-12-14T00:00:00.000Z"]);
  for (let i = 1; i <= 450; i++) addSample(stateDir, sample({ serverMs: i }), 30);
  const view = metricsView(stateDir, DEFAULT_CONFIG.metrics);
  expect(view.samples.length).toBeLessThanOrEqual(200);
  expect(view.samples.at(-1)!.serverMs).toBe(450);
});

test("a sample reads what it can and counts the searches once", async () => {
  const ctx = makeCtx({ home: folder() });
  recordSearch(100);
  recordSearch(300);
  const first = await takeSample(ctx, async () => new Response(JSON.stringify({ status: "ok" })));
  expect([first.searches, first.searchMs, first.pendingSummaries]).toEqual([2, 200, 0]);
  const second = await takeSample(ctx, async () => Promise.reject(new Error("down")));
  expect([second.searches, second.searchMs, second.serverMs]).toEqual([0, null, null]);
});

test("page and embedding counts come from gbrain's stats", async () => {
  const ctx = makeCtx({ home: folder() });
  await setSecret(ctx, "mcp-token", "test-token");
  const stats = { page_count: 7, chunk_count: 20, embedded_count: 12 };
  const answer = async (url: string | URL | Request) =>
    new Response(String(url).endsWith("/mcp") ? JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(stats) }] } }) : JSON.stringify({ status: "ok" }));
  const read = await takeSample(ctx, answer);
  expect([read.pages, read.pendingEmbeddings]).toEqual([7, 8]);
});

test("the options are checked when set", () => {
  expect(validateConfigValue(["metrics", "intervalMinutes"], 0)).toBe(0);
  expect(validateConfigValue(["metrics", "warn", "brainGb"], 5)).toBe(5);
  expect(() => validateConfigValue(["metrics", "intervalMinutes"], -1)).toThrow();
  expect(() => validateConfigValue(["metrics", "keepDays"], 0)).toThrow();
  expect(() => validateConfigValue(["metrics", "warn", "serverMs"], -5)).toThrow();
});
