// Mock "import past conversations" for the dev server (--mock): a few profiles, and an import that advances with time.

import type { BackfillCounts, BackfillPreview, BackfillProfile, BackfillProgress, BackfillRange } from "../../core/contract-backfill.ts";
import { emptyCounts, idleProgress } from "../../maintenance/backfill-state.ts";
import type { BackfillViewMethods } from "../types-backfill.ts";

interface Seed {
  profile: Omit<BackfillProfile, "sessions" | "existing">;
  /** Start dates of its sessions, newest first (the mock only needs them for the range). */
  days: string[];
  existing: number;
}

const days = (from: string, count: number, stepDays: number): string[] =>
  Array.from({ length: count }, (_, index) => new Date(Date.parse(`${from}T12:00:00Z`) - index * stepDays * 86_400_000).toISOString().slice(0, 10));

const SEEDS: Seed[] = [
  { profile: { id: "omp|c:/users/me/.omp", tool: "omp", label: "omp (.omp)", path: "C:\\Users\\me\\.omp", total: 412, oldest: "2026-04-02", newest: "2026-12-10" }, days: days("2026-12-10", 412, 0.6), existing: 65 },
  { profile: { id: "omp|c:/users/me/.ompb", tool: "omp", label: "omp (.ompb)", path: "C:\\Users\\me\\.ompb", total: 257, oldest: "2026-06-11", newest: "2026-12-10" }, days: days("2026-12-10", 257, 0.7), existing: 51 },
  { profile: { id: "pi|c:/users/me/.pi", tool: "pi", label: "pi (.pi)", path: "C:\\Users\\me\\.pi", total: 74, oldest: "2026-07-06", newest: "2026-12-09" }, days: days("2026-12-09", 74, 2), existing: 10 },
  { profile: { id: "claude-code|c:/users/me/.claude", tool: "claude-code", label: "Claude Code (.claude)", path: "C:\\Users\\me\\.claude", total: 903, oldest: "2026-03-02", newest: "2026-12-09" }, days: days("2026-12-09", 903, 0.3), existing: 0 },
  { profile: { id: "claude-code|c:/users/me/.claude-work", tool: "claude-code", label: "Claude Code (.claude-work)", path: "C:\\Users\\me\\.claude-work", total: 13, oldest: "2026-11-06", newest: "2026-12-09" }, days: days("2026-12-09", 13, 3), existing: 0 },
  { profile: { id: "codex|c:/users/me/.codex", tool: "codex", label: "Codex (.codex)", path: "C:\\Users\\me\\.codex", total: 28, oldest: "2026-03-19", newest: "2026-12-08" }, days: days("2026-12-08", 28, 8), existing: 0 },
  { profile: { id: "antigravity|c:/users/me/.gemini", tool: "antigravity", label: "Antigravity (.gemini)", path: "C:\\Users\\me\\.gemini", total: 98, oldest: "2026-08-28", newest: "2026-12-09" }, days: days("2026-12-09", 98, 1), existing: 0 },
];

const inRange = (day: string, range: BackfillRange) => (!range.from || day >= range.from) && (!range.to || day <= range.to);

export function mockBackfillMethods(now: () => number = Date.now): BackfillViewMethods {
  let progress: BackfillProgress = idleProgress();
  let startedAt = 0;
  let stoppedAt: number | null = null;
  let isRetried = false;

  /** A finished mock import leaves a few failures so the failure group can be seen and retried. */
  function failSome(count: number): void {
    progress.imported -= count;
    progress.failed = count;
    progress.failures = Array.from({ length: count }, (_, index) => ({
      title: `C:\\Users\\me\\.omp\\agent\\sessions\\2026-12-0${index + 1}\\session-${index + 1}.jsonl`,
      reason: 'gbrain put_page: { "error": "write_pending", "retry_after_ms": 1000 }',
      sessionId: `mock-${index}`,
      text: "Saving took too long to confirm",
      hint: "The page may have been saved. Trying again checks it.",
    }));
  }

  /** The import advances 12 sessions a second since it started (frozen at the stop). */
  function advance(): void {
    if (progress.state !== "running" && progress.state !== "stopping") return;
    const at = stoppedAt ?? now();
    const target = Math.min(progress.total, Math.floor(((at - startedAt) / 1000) * 12));
    progress.done = target;
    progress.imported = Math.round(target * 0.9);
    progress.empty = target - progress.imported;
    let left = target;
    for (const id of progress.profileIds) {
      const row = progress.perProfile[id];
      const take = Math.min(row.total, left);
      left -= take;
      Object.assign(row, { done: take, imported: Math.round(take * 0.9), empty: take - Math.round(take * 0.9) });
    }
    progress.etaAt = target >= progress.total ? null : new Date(at + ((progress.total - target) / 12) * 1000).toISOString();
    if (stoppedAt !== null) Object.assign(progress, { state: "stopped", finishedAt: new Date(stoppedAt).toISOString(), etaAt: null, current: null });
    else if (target >= progress.total) {
      Object.assign(progress, { state: "done", finishedAt: new Date(at).toISOString(), current: null });
      if (!isRetried && progress.total > 3) failSome(3);
    }
    else progress.current = { tool: "omp", title: "Clean up login error text" };
  }

  return {
    async getBackfillPreview(params = {}) {
      const range: BackfillRange = { from: params.from ?? null, to: params.to ?? null };
      const selected = new Set(params.profiles?.length ? params.profiles : SEEDS.map((seed) => seed.profile.id));
      const profiles: BackfillProfile[] = SEEDS.map((seed) => {
        const own = seed.days.filter((day) => inRange(day, range)).length;
        return { ...seed.profile, sessions: own, existing: Math.min(own, seed.existing) };
      });
      const chosen = profiles.filter((profile) => selected.has(profile.id));
      const sessions = chosen.reduce((sum, profile) => sum + profile.sessions, 0);
      const existing = chosen.reduce((sum, profile) => sum + profile.existing, 0);
      return { range, profiles, retentionFrom: null, isReady: true, isCaptureOn: true, offTimeSessions: 0, totals: { sessions, existing, pending: sessions - existing, empty: 0 } } satisfies BackfillPreview;
    },
    async startBackfill(request) {
      const preview = await this.getBackfillPreview({ profiles: request.profileIds, from: request.from ?? undefined, to: request.to ?? undefined });
      const rows = preview.profiles.filter((profile) => request.profileIds.includes(profile.id));
      const perProfile: Record<string, BackfillCounts> = Object.fromEntries(rows.map((row) => [row.id, emptyCounts(row.sessions - row.existing)]));
      startedAt = now();
      stoppedAt = null;
      isRetried = false;
      progress = { ...idleProgress(), state: "running", startedAt: new Date(startedAt).toISOString(), range: preview.range, profileIds: rows.map((row) => row.id), total: preview.totals.pending, perProfile };
      return structuredClone(progress);
    },
    async retryBackfillFailures() {
      isRetried = true;
      progress.existing += progress.failed;
      Object.assign(progress, { failed: 0, failures: [] });
      return structuredClone(progress);
    },
    async getBackfillProgress() {
      advance();
      return structuredClone(progress);
    },
    async stopBackfill() {
      if (progress.state === "running") stoppedAt = now();
      advance();
      return structuredClone(progress);
    },
  };
}
