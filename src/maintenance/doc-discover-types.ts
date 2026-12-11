// Shared types of the folder discovery scan (the engine API types live in core/contract.ts).

import type { DiscoverCounters } from "../core/contract-discover.ts";
import type { DiscoverConfig } from "../core/discover-defaults.ts";
import type { DiscoverPlatform } from "./doc-discover-platform.ts";

/** Documents found directly in one folder. */
export interface DirInfo {
  path: string;
  /** The git repository the folder is part of; null outside a repository. */
  repoRoot: string | null;
  md: number;
  /** Documents that are only boilerplate (README, LICENSE, CHANGELOG ...). */
  noise: number;
  bytes: number;
  newestMs: number;
  /** Documents modified in the last 30 days. */
  recent: number;
  /** First file names, sorted. */
  names: string[];
}

export interface RepoInfo {
  path: string;
  /** .git is a file: a linked worktree (or submodule). */
  gitIsFile: boolean;
}

export interface ScanBudgets {
  /** First phase (the user's own folders): the first results should be out by now. */
  priorityMs: number;
  /** Phase two (likely clone folders of every fixed drive) ends here, counted from the start. */
  hotMs: number;
  /** Everything ends here. */
  totalMs: number;
  maxDirs: number;
  maxEntries: number;
  /** Files stat-ed per folder; the rest are only counted. */
  statPerDir: number;
}

export const DEFAULT_SCAN_BUDGETS: ScanBudgets = { priorityMs: 5_000, hotMs: 20_000, totalMs: 35_000, maxDirs: 80_000, maxEntries: 2_000_000, statPerDir: 300 };

export const DAY_MS = 86_400_000;
/** A folder counts its files changed within this many days as recent. */
export const RECENT_DAYS = 30;
/** File names kept per folder as a sample for the proposal list and the AI prompt. */
export const SAMPLE_FILES = 8;

export type ScanPhase = "priority" | "drives" | "sweep";

export interface RootPlan {
  priority: string[];
  drives: string[];
  sweep: string[];
}

export interface DirEntryLike {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

/** The file system calls of the scan; tests replace them to simulate denied access, long paths and big trees. */
export interface FsOps {
  readdir(path: string): Promise<DirEntryLike[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number }>;
}

export interface ScanState {
  counters: DiscoverCounters;
  infos: DirInfo[];
  repos: Map<string, RepoInfo>;
  phase: ScanPhase | null;
}

export function createScanState(): ScanState {
  return {
    counters: { scannedDirs: 0, visitedEntries: 0, found: 0, cacheHits: 0, skippedDenied: 0, skippedLong: 0, skippedLinks: 0, skippedOffline: 0 },
    infos: [],
    repos: new Map(),
    phase: null,
  };
}

export interface CachedDir {
  mtimeMs: number;
  at: number;
  /** Names of the subfolders worth visiting (links, hidden and excluded ones left out). */
  dirs: string[];
  git: 0 | 1 | 2;
  md: { md: number; noise: number; bytes: number; newestMs: number; recent: number; names: string[] } | null;
}

export interface ScanCache {
  get(key: string): CachedDir | undefined;
  set(key: string, value: CachedDir): void;
}

export interface ScanDeps {
  platform: DiscoverPlatform;
  config: DiscoverConfig;
  budgets: ScanBudgets;
  /** Folders read and files stat-ed at the same time (small on a slow disk). */
  concurrency: { dirs: number; stats: number };
  clock: () => number;
  signal: AbortSignal;
  fs: FsOps;
  cache?: ScanCache;
  /** Called after each phase with the state so far. */
  onPhase?: (phase: ScanPhase, state: ScanState) => void;
}

export interface ScanOutcome {
  truncated: "time" | "dirs" | "entries" | null;
  aborted: boolean;
  phaseMs: Partial<Record<ScanPhase, number>>;
}
