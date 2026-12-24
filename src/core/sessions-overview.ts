// Types of the sessions overview (GET /sessions): the sessions gbrain stored, which of them a worklog page summarizes,
// and a filtered page of them.

/** Counts of the stored sessions. pending = stored but no worklog page yet. */
export interface SessionCounts {
  sessions: number;
  summarized: number;
  pending: number;
  /** When the newest session page was written (ISO); null with no sessions. */
  newestAt: string | null;
}

export interface SessionToolCounts extends SessionCounts {
  /** The AI tool that stored them (the folder under sessions/). */
  tool: string;
}

export interface SessionListItem {
  sessionId: string;
  tool: string;
  title: string;
  cwd: string | null;
  /** Session start date, yyyy-MM-dd (from the page slug). */
  date: string;
  /** When the newest page of the session was written (ISO). */
  capturedAt: string;
  /** How many pages (answer cycles) gbrain holds for the session. */
  cycles: number;
  isSummarized: boolean;
  /** summarized_by of the worklog page. */
  model: string | null;
  /** The worklog page that summarizes it (opens the existing viewer). */
  worklog: { date: string; id: string } | null;
  /** Set when summarizing gave up on this session after repeated failures; the list shows it as "cannot summarize". */
  giveUp?: { reason: string } | null;
}

export type SessionStateFilter = "all" | "summarized" | "pending";

export interface SessionsQuery {
  tool?: string;
  /** yyyy-MM-dd, both ends included. */
  from?: string;
  to?: string;
  state?: SessionStateFilter;
  /** Words that all must appear in the title or the work folder. */
  q?: string;
  offset?: number;
  limit?: number;
}

export interface SessionsOverview {
  totals: SessionCounts;
  /** Most sessions first. */
  tools: SessionToolCounts[];
  /** The filtered page, newest first. */
  items: SessionListItem[];
  /** Sessions that match the filter (all pages). */
  matched: number;
  offset: number;
  limit: number;
}

/** Why a stored session is no conversation of a person (see the skip rules in templates/omp/gbrain-memory.core.ts.tmpl). */
export type SessionSkipReason = "tool-folder" | "tool-instruction" | "greeting-only" | "empty";

/** A stored session the cleanup would remove. */
export interface SessionCleanupCandidate {
  sessionId: string;
  tool: string;
  title: string;
  cwd: string | null;
  reason: SessionSkipReason;
  /** Slugs of the session pages. */
  slugs: string[];
  /** Slug of the worklog page that summarizes it; null when there is none. */
  worklog: string | null;
}

/** Hours gbrain keeps a soft-deleted page: a restore works until then (gbrain's delete_page recovery window). */
export const CLEANUP_RESTORE_HOURS = 72;

export interface SessionCleanupPlan {
  candidates: SessionCleanupCandidate[];
  /** Candidates per reason. */
  byReason: Record<SessionSkipReason, number>;
  /** Pages the cleanup would remove (session pages and their worklog pages). */
  pages: number;
  restoreHours: number;
  /** Pages removed by cleanups inside the recovery window: what a restore would put back. */
  restorablePages: number;
  /** Days the copy of the removed pages is kept. */
  copyKeepDays: number;
  /** The newest copy of removed pages still on disk. */
  latestCopy: { folder: string; deleteAfter: string } | null;
}

export interface SessionCleanupResult {
  removedSessions: number;
  removedPages: number;
  failures: { sessionId: string; reason: string }[];
  restoreHours: number;
  /** The folder holding the removed pages; absent when there was nothing to remove. */
  copyFolder?: string;
  copyKeepDays: number;
}

export interface SessionRestoreResult {
  restoredPages: number;
  /** Pages the record names that gbrain no longer holds (the recovery window passed) or refused. */
  failures: { slug: string; reason: string }[];
}
