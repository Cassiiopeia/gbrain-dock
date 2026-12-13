// Takes a sample every metrics.intervalMinutes while gbrain-dock serve runs. Only cheap reads: a health check, the
// gbrain stats, a folder size walked without blocking, the session files. Search times are counted as the memory screen searches.

import { join } from "node:path";
import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import type { MetricSample } from "../core/contract-metrics.ts";
import { errorMessage } from "../core/errors.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";
import { localMcp } from "../maintenance/mcp-local.ts";
import { buildSessionsOverview } from "../maintenance/sessions-overview.ts";
import { probeHealth, type FetchLike } from "../serve/probes.ts";
import { addSample } from "./store.ts";

const MINUTE_MS = 60_000;
const STATS_TIMEOUT_MS = 10_000;

let searchCount = 0;
let searchTotalMs = 0;

export function recordSearch(milliseconds: number): void {
  searchCount++;
  searchTotalMs += milliseconds;
}

/** Page and embedding counts; nulls while the server is down or no token is stored yet. */
async function brainCounts(ctx: Ctx, fetchImpl?: FetchLike): Promise<{ pages: number | null; pendingEmbeddings: number | null }> {
  try {
    const mcp = await localMcp(ctx, loadConfig(ctx.stateDir), fetchImpl, STATS_TIMEOUT_MS);
    const stats = (await mcp?.callTool("get_stats", {})) as { page_count?: unknown; chunk_count?: unknown; embedded_count?: unknown } | undefined;
    const count = (value: unknown) => (typeof value === "number" ? value : null);
    const chunks = count(stats?.chunk_count);
    const embedded = count(stats?.embedded_count);
    return { pages: count(stats?.page_count), pendingEmbeddings: chunks === null || embedded === null ? null : Math.max(0, chunks - embedded) };
  } catch {
    // The health value of the same sample already records an unanswering server.
    return { pages: null, pendingEmbeddings: null };
  }
}

export async function takeSample(ctx: Ctx, fetchImpl?: FetchLike): Promise<MetricSample> {
  const started = performance.now();
  const health = await probeHealth(loadConfig(ctx.stateDir).port, { fetch: fetchImpl });
  const serverMs = health.ok ? Math.round(performance.now() - started) : null;
  let pendingSummaries: number | null = null;
  try {
    pendingSummaries = buildSessionsOverview(ctx, { limit: 1 }).totals.pending;
  } catch {
    // Unreadable session files: this value is left out of the sample.
  }
  const sample = {
    at: ctx.now().toISOString(),
    serverMs,
    brainBytes: await pathBytesAsync(join(ctx.gbrainHome, ".gbrain")),
    ...(serverMs === null ? { pages: null, pendingEmbeddings: null } : await brainCounts(ctx, fetchImpl)),
    pendingSummaries,
    searches: searchCount,
    searchMs: searchCount ? Math.round(searchTotalMs / searchCount) : null,
  };
  searchCount = 0;
  searchTotalMs = 0;
  return sample;
}

/** `tickMs` is how often the interval is checked; 0 turns measuring off (tests). */
export function startMetrics(ctx: Ctx, deps: { fetch?: FetchLike; tickMs?: number; log?: (message: string) => void } = {}): { stop(): void } {
  const tickMs = deps.tickMs ?? MINUTE_MS;
  if (!tickMs) return { stop: () => {} };
  let lastAt = 0;
  let isMeasuring = false;
  const timer = setInterval(() => {
    const { intervalMinutes, keepDays } = loadConfig(ctx.stateDir).metrics;
    if (!intervalMinutes || isMeasuring || ctx.now().getTime() - lastAt < intervalMinutes * MINUTE_MS) return;
    lastAt = ctx.now().getTime();
    isMeasuring = true;
    void takeSample(ctx, deps.fetch)
      .then((sample) => addSample(ctx.stateDir, sample, keepDays))
      .catch((error) => deps.log?.(`sample not taken: ${errorMessage(error)}`))
      .finally(() => (isMeasuring = false));
  }, tickMs);
  return { stop: () => clearInterval(timer) };
}
