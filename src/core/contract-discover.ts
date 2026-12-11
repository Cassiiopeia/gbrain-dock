// Types of the folder discovery API (POST/GET/DELETE /docs/discover): the candidates, how the AI steps went and the
// progress of the job. Split from contract.ts to keep both files short.

export type DiscoverCategory = "work_docs" | "code_docs" | "notes" | "noise";

/** One folder (or a one-level "*" pattern of sibling worktrees) the discovery proposes to index. */
export interface DiscoverCandidate {
  id: string;
  /** Forward-slash path; a pattern holds one "*" segment. */
  path: string;
  kind: "folder" | "pattern";
  mdCount: number;
  totalBytes: number;
  /** Newest modification time of a document, ISO; null when unknown. */
  newestAt: string | null;
  /** Documents modified in the last 30 days. */
  recentCount: number;
  sampleFiles: string[];
  repo: string | null;
  /** Folders a pattern stands for (1 for a plain folder). */
  members: number;
  score: number;
  recommend: boolean;
  category: DiscoverCategory;
  reason: string;
  /** Suggested gbrain source name ([A-Za-z0-9_-]). */
  sourceName: string;
  decidedBy: "ai" | "heuristic";
  confidence: "high" | "medium" | "low" | null;
}

export interface DiscoverCounters {
  scannedDirs: number;
  visitedEntries: number;
  found: number;
  cacheHits: number;
  skippedDenied: number;
  skippedLong: number;
  skippedLinks: number;
  skippedOffline: number;
}

/** One request of the AI refinement (a few folders). */
export interface DiscoverAiBatch {
  /** 1-based. */
  index: number;
  size: number;
  status: "queued" | "running" | "done" | "failed";
  /** When the request went out (ISO); the UI shows the remaining time from it. */
  startedAt: string | null;
  /** Seconds it took (done) or it ran before it failed. */
  seconds: number | null;
  reason: string | null;
}

/** The second AI step: uniting sibling folders into "*" patterns and leaving out duplicates; every proposal is checked on the disk. */
export interface DiscoverMergeInfo {
  /** skipped: not asked; none: the answer changed nothing; failed: the request or the answer was unusable (the rule list stays). */
  status: "running" | "used" | "none" | "failed" | "skipped";
  reason: string | null;
  /** Patterns the model proposed. */
  proposed: number;
  /** Patterns that matched real folders with documents and were used. */
  accepted: number;
  /** Folders left out of the list at the model's request. */
  dropped: number;
}

/**
 * How the AI refinement went: running, used (every folder answered), partial (some batches failed: their folders keep
 * the rule result), fallback (nothing answered: rule result with the reason), skipped (not asked).
 */
export interface DiscoverAiInfo {
  status: "pending" | "running" | "used" | "partial" | "fallback" | "skipped";
  reason: string | null;
  model: string | null;
  /** Chat completions URL the metadata went to (the configured company endpoint). */
  endpoint: string | null;
  candidatesSent: number;
  /** Requests in total. */
  batches: number;
  /** Folders answered from the earlier answers kept for identical folders (no request). */
  cached: number;
  /** Seconds one request may take before it counts as failed. */
  timeoutSeconds: number;
  /** Requests in flight at the same time. */
  parallel: number;
  batchList: DiscoverAiBatch[];
  /** The pattern proposal step that follows the classification; absent until it started. */
  merge?: DiscoverMergeInfo;
}

export interface DiscoverView {
  status: "idle" | "scanning" | "asking_ai" | "done" | "cancelled" | "failed";
  phase: "priority" | "drives" | "sweep" | "ai" | null;
  jobId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  elapsedMs: number;
  counters: DiscoverCounters;
  /** Why the scan stopped before it covered everything; null when it finished. */
  truncated: "time" | "dirs" | "entries" | null;
  /** Folders the scan started from. */
  roots: string[];
  /** Candidates found so far (provisional while scanning), best first. */
  candidates: DiscoverCandidate[];
  ai: DiscoverAiInfo;
  /** The JSON the model gets (first batch, shortened): paths with the user name masked, counts and file names only. */
  preview: string | null;
  /** Milliseconds per finished phase. */
  phaseMs: Partial<Record<"priority" | "drives" | "sweep" | "ai", number>>;
  error: string | null;
}
