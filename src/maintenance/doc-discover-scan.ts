// The folder scan: reads folder listings and file sizes/times only (never file contents), in three phases so useful
// results appear early on a PC with many drives:
//   priority  the user's known folders, OneDrive and the usual clone folders in the profile
//   drives    two levels of every fixed drive; only folders named like work folders (or holding .git) are read deeper
//   sweep     everything else, until the time, folder or entry budget runs out
// A git repository is entered once: inside it only documentation folders (docs, notes, wiki ...) are read, so a
// large source tree costs one listing. Links, junctions, cloud-only folders and unreadable folders are skipped and counted.

import { CACHE_MAX_AGE_MS } from "./doc-discover-cache.ts";
import { isHotDirName } from "./doc-discover-roots.ts";
import { isNoiseFileName } from "./doc-discover-noise.ts";
import { joinPath, normalizePath, pathKeyOf, toFsPath } from "./doc-discover-paths.ts";
import { DAY_MS, RECENT_DAYS, SAMPLE_FILES, type CachedDir, type DirEntryLike, type DirInfo, type RootPlan, type ScanDeps, type ScanOutcome, type ScanPhase, type ScanState } from "./doc-discover-types.ts";

/** Folder levels read inside a git repository (docs/a/b/c is level 4). */
const REPO_MAX_DEPTH = 4;
const YIELD_EVERY = 48;

type Lane = "hot" | "probe" | "cold";

interface Item {
  path: string;
  depth: number;
  lane: Lane;
  probe: number;
  repo: string | null;
  repoDepth: number;
  inDocs: boolean;
}

class Queue {
  private items: Item[] = [];
  private head = 0;
  push(item: Item): void {
    this.items.push(item);
  }
  shift(): Item | undefined {
    if (this.head >= this.items.length) return undefined;
    const item = this.items[this.head++];
    if (this.head > 4096 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return item;
  }
  get length(): number {
    return this.items.length - this.head;
  }
}

function isTooLongError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "ENAMETOOLONG" || code === "ELOOP";
}

function limiter(max: number): <T>(work: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await work();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function runScan(deps: ScanDeps, state: ScanState, plan: RootPlan): Promise<ScanOutcome> {
  const { config, budgets, platform, fs, cache, signal, clock } = deps;
  const extensions = new Set(config.extensions);
  const excludeDirs = new Set(config.excludeDirs);
  const repoDocDirs = new Set(config.repoDocDirs);
  const excludePaths = config.excludePaths;
  const statLimit = limiter(Math.max(1, deps.concurrency.stats));
  const seen = new Set<string>();
  const hot = new Queue();
  const probe = new Queue();
  const cold = new Queue();
  const outcome: ScanOutcome = { truncated: null, aborted: false, phaseMs: {} };
  const started = clock();
  const recentSince = deps.clock() - RECENT_DAYS * DAY_MS;
  let visits = 0;

  const isExcludedPath = (path: string) => {
    const key = pathKeyOf(path);
    return excludePaths.some((prefix) => key === prefix || key.startsWith(`${prefix}/`));
  };
  const enqueue = (queue: Queue, item: Item): boolean => {
    const key = pathKeyOf(item.path);
    if (seen.has(key)) return false;
    seen.add(key);
    queue.push(item);
    return true;
  };
  const seed = (queue: Queue, path: string, lane: Lane) => enqueue(queue, { path: normalizePath(path), depth: 0, lane, probe: 0, repo: null, repoDepth: 0, inDocs: false });

  async function summarizeFiles(folder: string, names: string[]): Promise<NonNullable<CachedDir["md"]>> {
    let noise = 0;
    for (const name of names) if (isNoiseFileName(name)) noise++;
    const sorted = [...names].sort();
    const statted = sorted.slice(0, budgets.statPerDir);
    let bytes = 0;
    let newestMs = 0;
    let recent = 0;
    await Promise.all(
      statted.map((name) =>
        statLimit(async () => {
          const path = toFsPath(joinPath(folder, name));
          if (!path) return;
          try {
            const info = await fs.stat(path);
            bytes += info.size;
            if (info.mtimeMs > newestMs) newestMs = info.mtimeMs;
            if (info.mtimeMs >= recentSince) recent++;
          } catch {
            // A file that vanished or is locked still counts as a document; only its size and time are unknown.
          }
        }),
      ),
    );
    return { md: names.length, noise, bytes, newestMs, recent, names: sorted.slice(0, SAMPLE_FILES) };
  }

  /** Listing of a folder: from the cache when its time is unchanged, else read. null when it cannot be read. */
  async function listFolder(item: Item): Promise<CachedDir | null> {
    const fsPath = toFsPath(item.path);
    if (!fsPath) {
      state.counters.skippedLong++;
      return null;
    }
    const key = pathKeyOf(item.path);
    const cached = cache?.get(key);
    if (cached && clock() - cached.at < CACHE_MAX_AGE_MS) {
      try {
        const info = await fs.stat(fsPath);
        if (info.mtimeMs === cached.mtimeMs) {
          state.counters.cacheHits++;
          return cached;
        }
      } catch {
        // The folder cannot be examined any more; the read below reports why.
      }
    }
    let entries: DirEntryLike[];
    let mtimeMs = 0;
    try {
      entries = await fs.readdir(fsPath);
      if (cache) mtimeMs = (await fs.stat(fsPath)).mtimeMs;
    } catch (error) {
      // The folder cannot be listed: count why and skip it; the scan goes on with its siblings.
      if (isTooLongError(error)) state.counters.skippedLong++;
      else state.counters.skippedDenied++;
      return null;
    }
    state.counters.visitedEntries += entries.length;
    const dirs: string[] = [];
    const files: string[] = [];
    let git: 0 | 1 | 2 = 0;
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (lower === ".git") {
        git = entry.isDirectory() ? 1 : 2;
        continue;
      }
      if (entry.isSymbolicLink()) {
        state.counters.skippedLinks++;
        continue;
      }
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !excludeDirs.has(lower)) dirs.push(entry.name);
      } else if (entry.isFile()) {
        const dot = lower.lastIndexOf(".");
        if (dot > 0 && extensions.has(lower.slice(dot))) files.push(entry.name);
      }
    }
    const md = files.length ? await summarizeFiles(item.path, files) : null;
    const listing: CachedDir = { mtimeMs, at: clock(), dirs, git, md };
    cache?.set(key, listing);
    return listing;
  }

  function childOf(item: Item, name: string): { queue: Queue; child: Item } | null {
    const lower = name.toLowerCase();
    const path = joinPath(item.path, name);
    if (isExcludedPath(path)) return null;
    if (item.repo !== null) {
      const docDir = repoDocDirs.has(lower);
      if (item.repoDepth + 1 > REPO_MAX_DEPTH || (!item.inDocs && !docDir)) return null;
      return { queue: hot, child: { path, depth: item.depth + 1, lane: "hot", probe: 0, repo: item.repo, repoDepth: item.repoDepth + 1, inDocs: true } };
    }
    if (item.depth + 1 > config.maxDepth) return null;
    const base = { path, depth: item.depth + 1, repo: null, repoDepth: 0, inDocs: false };
    if (item.lane === "hot") return { queue: hot, child: { ...base, lane: "hot", probe: 0 } };
    if (item.lane === "cold") return { queue: cold, child: { ...base, lane: "cold", probe: 0 } };
    if (isHotDirName(name)) return { queue: hot, child: { ...base, lane: "hot", probe: 0 } };
    return item.probe < 2 ? { queue: probe, child: { ...base, lane: "probe", probe: item.probe + 1 } } : { queue: cold, child: { ...base, lane: "cold", probe: 0 } };
  }

  async function visit(item: Item): Promise<void> {
    if (platform.isCloudOnly(item.path)) {
      state.counters.skippedOffline++;
      return;
    }
    const listing = await listFolder(item);
    state.counters.scannedDirs++;
    if (!listing) return;
    let current = item;
    if (listing.git > 0) {
      current = { ...item, repo: item.path, repoDepth: 0, inDocs: false, lane: "hot" };
      if (!state.repos.has(pathKeyOf(item.path))) state.repos.set(pathKeyOf(item.path), { path: item.path, gitIsFile: listing.git === 2 });
    }
    if (listing.md) {
      const info: DirInfo = { path: item.path, repoRoot: current.repo, ...listing.md };
      state.infos.push(info);
      if (listing.md.md >= 3) state.counters.found++;
    }
    for (const name of listing.dirs) {
      const next = childOf(current, name);
      if (next) enqueue(next.queue, next.child);
    }
  }

  function limitHit(): ScanOutcome["truncated"] {
    if (state.counters.scannedDirs >= budgets.maxDirs) return "dirs";
    if (state.counters.visitedEntries >= budgets.maxEntries) return "entries";
    return null;
  }

  /** Runs the queues (first one first) with a few parallel readers until they are empty, the deadline passes or a budget is hit. */
  async function drain(queues: Queue[], deadline: number): Promise<"empty" | "deadline" | "limit" | "aborted"> {
    let active = 0;
    let stop: "deadline" | "limit" | "aborted" | null = null;
    let waiters: (() => void)[] = [];
    const wake = () => {
      const pending = waiters;
      waiters = [];
      for (const resolve of pending) resolve();
    };
    const next = () => {
      for (const queue of queues) {
        const item = queue.shift();
        if (item) return item;
      }
      return undefined;
    };
    async function worker(): Promise<void> {
      while (!stop) {
        if (signal.aborted) {
          stop = "aborted";
          break;
        }
        if (clock() >= deadline) {
          stop = "deadline";
          break;
        }
        const hit = limitHit();
        if (hit) {
          outcome.truncated = hit;
          stop = "limit";
          break;
        }
        const item = next();
        if (!item) {
          if (active === 0) break;
          await new Promise<void>((resolve) => waiters.push(resolve));
          continue;
        }
        active++;
        try {
          await visit(item);
          if (++visits % YIELD_EVERY === 0) await yieldTurn();
        } finally {
          active--;
          wake();
        }
      }
      wake();
    }
    await Promise.all(Array.from({ length: Math.max(1, deps.concurrency.dirs) }, worker));
    return stop ?? "empty";
  }

  async function phase(name: ScanPhase, queues: Queue[], deadline: number): Promise<boolean> {
    state.phase = name;
    const phaseStart = clock();
    const result = await drain(queues, deadline);
    outcome.phaseMs[name] = clock() - phaseStart;
    deps.onPhase?.(name, state);
    if (result === "aborted") outcome.aborted = true;
    return result !== "aborted" && result !== "limit";
  }

  for (const root of plan.priority) seed(hot, root, "hot");
  if (!(await phase("priority", [hot], started + budgets.priorityMs))) return outcome;

  for (const root of plan.drives) seed(probe, root, "probe");
  if (!(await phase("drives", [hot, probe], started + budgets.hotMs))) return outcome;

  for (const root of plan.sweep) seed(cold, root, "cold");
  for (const root of plan.drives) seed(cold, root, "cold");
  const finished = await phase("sweep", [hot, probe, cold], started + budgets.totalMs);
  if (finished && (hot.length || probe.length || cold.length)) outcome.truncated ??= "time";
  return outcome;
}
