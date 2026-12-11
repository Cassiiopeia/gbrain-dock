// Mock of the folder discovery for the standalone --mock UI: a job that advances a step per poll and ends with fixed proposals.

import type { DiscoverCandidate, DiscoverView } from "../../core/contract-discover.ts";
import type { AddFoldersResult, DocsFolderEntry, EngineAdapter } from "../types.ts";

const SAMPLE: Omit<DiscoverCandidate, "id">[] = [
  { path: "D:/repo-worktree/*/docs", kind: "pattern", mdCount: 54, totalBytes: 612_000, newestAt: "2026-12-05T09:00:00.000Z", recentCount: 21, sampleFiles: ["architecture.md", "api.md", "runbook.md"], repo: "repo-worktree", members: 3, score: 78, recommend: true, category: "code_docs", reason: "The same docs folder in 3 worktrees, many recent edits", sourceName: "repo-worktree", decidedBy: "ai", confidence: "high" },
  { path: "C:/Users/me/Documents/work/meetings", kind: "folder", mdCount: 48, totalBytes: 310_000, newestAt: "2026-11-30T09:00:00.000Z", recentCount: 9, sampleFiles: ["meeting_2026-11-02.md", "meeting_2026-11-09.md"], repo: null, members: 1, score: 67, recommend: true, category: "work_docs", reason: "Meeting notes still growing", sourceName: "meetings", decidedBy: "ai", confidence: "high" },
  { path: "C:/Users/me/notes", kind: "folder", mdCount: 31, totalBytes: 120_000, newestAt: "2026-10-12T09:00:00.000Z", recentCount: 2, sampleFiles: ["idea-1.md", "idea-2.md"], repo: null, members: 1, score: 55, recommend: true, category: "notes", reason: "Personal notes", sourceName: "notes", decidedBy: "ai", confidence: "medium" },
  { path: "D:/lib/vendor-docs", kind: "folder", mdCount: 120, totalBytes: 2_400_000, newestAt: "2021-03-02T09:00:00.000Z", recentCount: 0, sampleFiles: ["CHANGELOG.md", "LICENSE.md", "api.md"], repo: null, members: 1, score: 5, recommend: false, category: "noise", reason: "Copy of external library docs", sourceName: "vendor-docs", decidedBy: "ai", confidence: "high" },
];

const STEPS: DiscoverView["phase"][] = ["priority", "drives", "sweep"];

/** The folder methods of the mock store plus the mock discovery (added folders go through the store's own add logic). */
export function withMockDiscover<T extends Pick<EngineAdapter, "addFolder" | "listFolders">>(folders: T): T & Pick<EngineAdapter, "startDiscover" | "getDiscover" | "cancelDiscover" | "retryDiscoverAi" | "addFolders"> {
  return { ...folders, ...discoverMethods((path) => folders.addFolder(path), folders.listFolders) };
}

function discoverMethods(addOne: (path: string) => Promise<unknown>, listFolders: () => Promise<DocsFolderEntry[]>): Pick<EngineAdapter, "startDiscover" | "getDiscover" | "cancelDiscover" | "retryDiscoverAi" | "addFolders"> {
  let polls = -1;
  let cancelled = false;
  const empty = (): DiscoverView => ({
    status: "idle", phase: null, jobId: null, startedAt: null, finishedAt: null, elapsedMs: 0,
    counters: { scannedDirs: 0, visitedEntries: 0, found: 0, cacheHits: 0, skippedDenied: 0, skippedLong: 0, skippedLinks: 0, skippedOffline: 0 },
    truncated: null, roots: ["C:/Users/me", "D:/", "E:/"], candidates: [], ai: { status: "pending", reason: null, model: null, endpoint: null, candidatesSent: 0, batches: 0, cached: 0, timeoutSeconds: 0, parallel: 0, batchList: [] }, preview: null, phaseMs: {}, error: null,
  });
  const view = (): DiscoverView => {
    if (polls < 0) return empty();
    const base = empty();
    if (cancelled) return { ...base, status: "cancelled", jobId: "mock" };
    const done = polls >= 6;
    const shown = SAMPLE.slice(0, Math.min(SAMPLE.length, Math.max(0, polls)));
    return {
      ...base,
      status: done ? "done" : polls >= 4 ? "asking_ai" : "scanning",
      phase: done ? null : polls >= 4 ? "ai" : STEPS[Math.min(polls, 2)],
      jobId: "mock",
      startedAt: "2026-12-07T09:00:00.000Z",
      elapsedMs: polls * 700,
      counters: { ...base.counters, scannedDirs: polls * 420, found: shown.length, visitedEntries: polls * 3100 },
      candidates: shown.map((item, index) => ({ ...item, id: `c${index + 1}` })),
      ai: done ? { status: "used", reason: null, model: "gpt-5-mini", endpoint: "mock endpoint (/chat/completions)", candidatesSent: SAMPLE.length, batches: 1, cached: 0, timeoutSeconds: 180, parallel: 2, batchList: [{ index: 1, size: SAMPLE.length, status: "done", startedAt: null, seconds: 7, reason: null }] } : base.ai,
      preview: done ? JSON.stringify({ items: [{ id: "c1", p: "D:/repo-worktree/*/docs", n: 54, kb: 598, new: "2026-12-05", rc: 21, f: ["architecture.md"] }] }) : null,
    };
  };
  return {
    async startDiscover() {
      polls = 0;
      cancelled = false;
      return view();
    },
    async getDiscover() {
      if (polls >= 0 && !cancelled && polls < 6) polls++;
      return view();
    },
    async retryDiscoverAi() {
      return view();
    },
    async cancelDiscover() {
      if (polls >= 0 && polls < 6) cancelled = true;
      return view();
    },
    async addFolders(items): Promise<AddFoldersResult> {
      const added: string[] = [];
      const skipped: { path: string; reason: string }[] = [];
      for (const item of items) {
        try {
          await addOne(item.path);
          added.push(item.path);
        } catch (error) {
          // The mock reports each refused folder the way the engine adapter does, and goes on with the rest.
          skipped.push({ path: item.path, reason: error instanceof Error ? error.message : String(error) });
        }
      }
      return { added, skipped, folders: await listFolders() };
    },
  };
}
