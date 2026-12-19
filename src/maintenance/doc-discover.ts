// The folder discovery job behind POST/GET/DELETE /docs/discover: scan the PC (doc-discover-scan), roll the folders up
// into proposals (doc-discover-rollup), score them (doc-discover-score) and, when asked and possible, refine them with
// the company chat model (doc-discover-ai). One job runs at a time; its progress and provisional candidates are
// readable while it runs, and it can be cancelled.

import { nodeFs } from "./doc-discover-fs.ts";
import type { DiscoverAiInfo, DiscoverCandidate, DiscoverView } from "../core/contract-discover.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { Ctx } from "../core/context.ts";
import { cleanDiscoverConfig } from "../core/discover-defaults.ts";
import { errorMessage } from "../core/errors.ts";
import type { FetchLike } from "../serve/probes.ts";
import { refineWithAi } from "./doc-discover-ai.ts";
import { aiCachePath, loadAiCache } from "./doc-discover-ai-cache.ts";
import { mergeWithAi } from "./doc-discover-merge-ai.ts";
import { cachePath, cacheSignature, loadCache, type PersistentCache } from "./doc-discover-cache.ts";
import { defaultPlatform, type DiscoverPlatform } from "./doc-discover-platform.ts";
import { planRoots } from "./doc-discover-roots.ts";
import { overlapsRegistered, rollUp } from "./doc-discover-rollup.ts";
import { runScan } from "./doc-discover-scan.ts";
import { rankCandidates } from "./doc-discover-score.ts";
import { createScanState, DEFAULT_SCAN_BUDGETS, type FsOps, type RootPlan, type ScanBudgets, type ScanState } from "./doc-discover-types.ts";
import { normalizePath } from "./doc-discover-paths.ts";
import { isInternalFolder } from "../core/internal-folders.ts";

/** Candidates kept in a result. */
export const MAX_RESULT_CANDIDATES = 100;
const INTERIM_REFRESH_MS = 600;

export interface DocDiscoverDeps {
  requestCtx: () => Ctx;
  fetch?: FetchLike;
  platform?: DiscoverPlatform;
  /** Start folders; default: planned from this PC (an isolated run only from DISCOVER_ROOTS or its own home). */
  roots?: RootPlan;
  budgets?: Partial<ScanBudgets>;
  concurrency?: { dirs: number; stats: number };
  fs?: FsOps;
  clock?: () => number;
  apiKey?: () => Promise<string | null>;
  aiTimeoutMs?: number;
  aiBatchSize?: number;
  aiParallel?: number;
  /** false: no cache files (scan results, AI answers). */
  cache?: boolean;
}

export interface DocDiscover {
  start(opts?: { ai?: boolean }): DiscoverView;
  view(): DiscoverView;
  cancel(): DiscoverView;
  /** Asks the AI again for the folders of the finished job it did not answer (a failed batch). */
  retryAi(): DiscoverView;
  /** Resolves when the running job has ended (tests). */
  settled(): Promise<void>;
}

const NO_AI: DiscoverAiInfo = { status: "pending", reason: null, model: null, endpoint: null, candidatesSent: 0, batches: 0, cached: 0, timeoutSeconds: 0, parallel: 0, batchList: [] };

/** An isolated run (--home) never reads the real PC: its roots come from DISCOVER_ROOTS / DISCOVER_DRIVES or its own home. */
async function isolatedPlan(ctx: Ctx, platform: DiscoverPlatform): Promise<RootPlan> {
  const list = (name: string) => (ctx.env[name] ?? "").split(";").map((part) => part.trim()).filter(Boolean).map(normalizePath);
  const priority = list("DISCOVER_ROOTS");
  const drives = list("DISCOVER_DRIVES");
  if (priority.length || drives.length) return { priority, drives, sweep: [] };
  return planRoots(platform, cleanDiscoverConfig(ctx.config.discover), (path) => isInternalFolder(ctx, path));
}

interface Job {
  id: string;
  ac: AbortController;
  startedMs: number;
  finishedMs: number | null;
  status: DiscoverView["status"];
  state: ScanState;
  roots: string[];
  candidates: DiscoverCandidate[] | null;
  ai: DiscoverAiInfo;
  preview: string | null;
  truncated: DiscoverView["truncated"];
  phaseMs: DiscoverView["phaseMs"];
  error: string | null;
  interim: { at: number; candidates: DiscoverCandidate[] };
}

export function createDocDiscover(deps: DocDiscoverDeps): DocDiscover {
  const clock = deps.clock ?? Date.now;
  let job: Job | null = null;
  let running: Promise<void> = Promise.resolve();

  const registeredPaths = (ctx: Ctx) => ctx.config.docsFolders.map((entry) => entry.path);

  function interimCandidates(current: Job, ctx: Ctx): DiscoverCandidate[] {
    const now = clock();
    if (now - current.interim.at < INTERIM_REFRESH_MS) return current.interim.candidates;
    const rolled = rollUp(current.state.infos, current.state.repos, registeredPaths(ctx), cleanDiscoverConfig(ctx.config.discover));
    current.interim = { at: now, candidates: rankCandidates(rolled, now, MAX_RESULT_CANDIDATES) };
    return current.interim.candidates;
  }

  /** Proposals the user has registered since the search, or that overlap a registered folder, are left out, also after a page reload. */
  function withoutRegistered(candidates: DiscoverCandidate[]): DiscoverCandidate[] {
    const registered = registeredPaths(deps.requestCtx());
    return registered.length ? candidates.filter((candidate) => !overlapsRegistered(candidate.path, registered)) : candidates;
  }

  function view(): DiscoverView {
    if (!job) {
      return { status: "idle", phase: null, jobId: null, startedAt: null, finishedAt: null, elapsedMs: 0, counters: createScanState().counters, truncated: null, roots: [], candidates: [], ai: { ...NO_AI }, preview: null, phaseMs: {}, error: null };
    }
    const current = job;
    const scanning = current.status === "scanning";
    return {
      status: current.status,
      phase: current.status === "asking_ai" ? "ai" : scanning ? current.state.phase : null,
      jobId: current.id,
      startedAt: new Date(current.startedMs).toISOString(),
      finishedAt: current.finishedMs === null ? null : new Date(current.finishedMs).toISOString(),
      elapsedMs: (current.finishedMs ?? clock()) - current.startedMs,
      counters: { ...current.state.counters },
      truncated: current.truncated,
      roots: current.roots,
      candidates: current.status === "cancelled" ? [] : withoutRegistered(current.candidates ?? (scanning ? interimCandidates(current, deps.requestCtx()) : current.interim.candidates)),
      ai: current.ai,
      preview: current.preview,
      phaseMs: { ...current.phaseMs },
      error: current.error,
    };
  }

  async function run(current: Job, ctx: Ctx, wantAi: boolean): Promise<void> {
    const config = cleanDiscoverConfig(ctx.config.discover);
    const platform = deps.platform ?? defaultPlatform(ctx);
    const plan = deps.roots ?? (ctx.isolated ? await isolatedPlan(ctx, platform) : await planRoots(platform, config, (path) => isInternalFolder(ctx, path)));
    current.roots = [...plan.priority, ...plan.drives, ...plan.sweep];
    let cache: PersistentCache | undefined;
    if (deps.cache !== false) cache = loadCache(cachePath(ctx), cacheSignature(config), clock);
    const outcome = await runScan(
      {
        platform,
        config,
        budgets: { ...DEFAULT_SCAN_BUDGETS, ...deps.budgets },
        concurrency: deps.concurrency ?? { dirs: 6, stats: 16 },
        clock,
        signal: current.ac.signal,
        fs: deps.fs ?? nodeFs,
        cache,
      },
      current.state,
      plan,
    );
    current.phaseMs = { ...outcome.phaseMs };
    if (outcome.aborted || current.ac.signal.aborted) return;
    current.truncated = outcome.truncated;
    if (cache) {
      try {
        await cache.save();
      } catch {
        // The cache is only a speed-up for the next scan; an unwritable state folder must not fail this one.
      }
    }
    const now = clock();
    // Engine data, the state folder and hidden tool folders are never proposed
    const rolled = rollUp(current.state.infos, current.state.repos, registeredPaths(ctx), config).filter((item) => !isInternalFolder(ctx, item.path));
    const candidates = rankCandidates(rolled, now, MAX_RESULT_CANDIDATES);
    current.interim = { at: now, candidates };
    if (!wantAi || !candidates.length) {
      current.ai = { ...NO_AI, status: "skipped", reason: !wantAi ? m("discover.aiOff") : m("discover.noCandidates") };
      current.candidates = candidates;
    } else {
      current.candidates = candidates;
      await askAi(current, ctx);
      return;
    }
    current.status = "done";
    current.finishedMs = clock();
  }

  /** The AI step: the rule-based list is already shown; every batch's answer updates it as it arrives. */
  async function askAi(current: Job, ctx: Ctx): Promise<void> {
    current.status = "asking_ai";
    current.finishedMs = null;
    const aiStart = clock();
    const cache = deps.cache === false ? undefined : loadAiCache(aiCachePath(ctx), clock);
    const refined = await refineWithAi(current.candidates ?? [], ctx, {
      fetch: deps.fetch,
      apiKey: deps.apiKey,
      signal: current.ac.signal,
      timeoutMs: deps.aiTimeoutMs,
      batchSize: deps.aiBatchSize,
      parallel: deps.aiParallel,
      cache,
      onProgress: (update) => {
        if (current.ac.signal.aborted) return;
        current.candidates = update.candidates;
        current.ai = update.info;
        current.preview = update.preview;
      },
    });
    if (current.ac.signal.aborted) return;
    current.candidates = refined.candidates;
    current.ai = refined.info;
    current.preview = refined.preview;
    // Uniting folders into patterns needs the classification; without it (no key, every request failed) the rule list stays as it is.
    if (refined.info.status === "used" || refined.info.status === "partial") {
      const merged = await mergeWithAi(refined.candidates, ctx, {
        fetch: deps.fetch,
        apiKey: deps.apiKey,
        signal: current.ac.signal,
        timeoutMs: deps.aiTimeoutMs,
        cache,
        fs: deps.fs ?? nodeFs,
        roots: current.roots,
        registered: registeredPaths(ctx),
        clock,
        onProgress: (merge) => {
          if (!current.ac.signal.aborted) current.ai = { ...current.ai, merge };
        },
      });
      if (current.ac.signal.aborted) return;
      current.candidates = merged.candidates;
      current.ai = { ...refined.info, merge: merged.merge };
    }
    current.phaseMs.ai = (current.phaseMs.ai ?? 0) + clock() - aiStart;
    try {
      await cache?.save();
    } catch {
      // The answers cache only saves requests next time; an unwritable state folder must not fail this search.
    }
    current.status = "done";
    current.finishedMs = clock();
  }

  return {
    start(opts = {}) {
      if (job && (job.status === "scanning" || job.status === "asking_ai")) throw new DockError("already_running", m("discover.alreadyRunning"));
      const ctx = deps.requestCtx();
      const wantAi = opts.ai ?? cleanDiscoverConfig(ctx.config.discover).ai;
      const current: Job = {
        id: `d${clock().toString(36)}`,
        ac: new AbortController(),
        startedMs: clock(),
        finishedMs: null,
        status: "scanning",
        state: createScanState(),
        roots: [],
        candidates: null,
        ai: { ...NO_AI },
        preview: null,
        truncated: null,
        phaseMs: {},
        error: null,
        interim: { at: 0, candidates: [] },
      };
      job = current;
      running = run(current, ctx, wantAi).catch((error) => {
        if (current.ac.signal.aborted) return;
        current.status = "failed";
        current.error = errorMessage(error);
        current.finishedMs = clock();
      });
      return view();
    },
    view,
    retryAi() {
      const current = job;
      if (!current || current.status !== "done" || !current.candidates || (current.ai.status !== "partial" && current.ai.status !== "fallback")) {
        throw new DockError("bad_request", m("discover.nothingToAsk"));
      }
      const ctx = deps.requestCtx();
      running = askAi(current, ctx).catch((error) => {
        if (current.ac.signal.aborted) return;
        // The rule-based list stays; only the AI step ended badly.
        current.ai = { ...current.ai, status: "fallback", reason: errorMessage(error) };
        current.status = "done";
        current.finishedMs = clock();
      });
      return view();
    },
    cancel() {
      if (job && (job.status === "scanning" || job.status === "asking_ai")) {
        job.ac.abort();
        job.status = "cancelled";
        job.finishedMs = clock();
      }
      return view();
    },
    settled: () => running,
  };
}
