// Types of the "import past conversations" API (GET/POST /backfill*): the AI tool profiles found on this PC, a preview
// of what an import would add, and the progress of a running import.

/** Id of an AI tool whose past conversations can be imported: "omp", "pi", "claude-code", "codex", ... (maintenance/backfill-sources). */
export type BackfillTool = string;

/** Inclusive local dates (YYYY-MM-DD) of a session's start; null = no limit on that side. */
export interface BackfillRange {
  from: string | null;
  to: string | null;
}

/** One profile folder of an AI tool (~/.omp, ~/.ompb, ~/.claude, ~/.claude-work, ~/.codex, ...) and what its sessions folder holds. */
export interface BackfillProfile {
  /** Stable key: "<tool>|<profile folder, lower case, forward slashes>". */
  id: string;
  tool: BackfillTool;
  /** Name shown in the list, e.g. "omp (.ompb)". */
  label: string;
  /** Profile folder. */
  path: string;
  /** Sessions in the chosen range. */
  sessions: number;
  /** Of those, already in gbrain. */
  existing: number;
  /** Sessions in the whole sessions folder, whatever the range. */
  total: number;
  /** Start dates of the oldest and newest session of the folder; null when it has none. */
  oldest: string | null;
  newest: string | null;
}

export interface BackfillPreview {
  /** The range the numbers are for (the retention limit already applied). */
  range: BackfillRange;
  profiles: BackfillProfile[];
  /** Over the selected profiles, a session found in two profiles counted once. empty: sessions an earlier import found without conversation and that did not change since (not pending). */
  totals: { sessions: number; existing: number; pending: number; empty: number };
  /** Set when sessions older than the retention period of the summaries are left out (they would be deleted again). */
  retentionFrom: string | null;
  /** Whether an import can run now: gbrain is set up (an MCP token is stored). */
  isReady: boolean;
  /** false when saving sessions is switched off in the settings: an import is not offered then. */
  isCaptureOn: boolean;
  /** Conversations not in gbrain yet that hold turns from while saving was off. */
  offTimeSessions: number;
}

export interface BackfillStartRequest {
  /** Profile ids from the preview; the import covers exactly these. */
  profileIds: string[];
  from?: string | null;
  to?: string | null;
  /** Leave out what was said while saving was off; the default imports it too, the person asked for the whole past. */
  isOffTimeSkipped?: boolean;
}

/** idle: never run; running; stopping: stop asked, the page being written finishes; stopped: by the user; paused: waiting for gbrain, resumes by itself; failed: stopped by an error, the user starts it again; done. */
export type BackfillState = "idle" | "running" | "stopping" | "stopped" | "paused" | "failed" | "done";

export interface BackfillCounts {
  /** Sessions to go through. */
  total: number;
  /** Sessions gone through (imported, already there, empty or failed). */
  done: number;
  imported: number;
  /** Already in gbrain. */
  existing: number;
  /** No conversation to save (only tool calls, or an empty file). */
  empty: number;
  failed: number;
}

export interface BackfillFailure {
  /** The session file. */
  title: string;
  /** The raw error text. */
  reason: string;
  /** Absent on records written before the id was kept; the file path then finds the session again. */
  sessionId?: string;
  profileId?: string;
  /** One short Korean line and what to do (core/failure-reason.ts), filled in when the progress is read. */
  text?: string;
  hint?: string;
}

export interface BackfillProgress extends BackfillCounts {
  isOffTimeSkipped?: boolean;
  state: BackfillState;
  startedAt: string | null;
  finishedAt: string | null;
  range: BackfillRange;
  profileIds: string[];
  /** Counts per profile id. */
  perProfile: Record<string, BackfillCounts>;
  /** The session being written. */
  current: { tool: string; title: string } | null;
  /** Failures not settled yet, newest last (at most 200). */
  failures: BackfillFailure[];
  /** Lines left out because their format is not known (tools that do not document it). */
  skippedLines?: number;
  /** Set while only the recorded failures are tried again: how many and how far. */
  retry: { total: number; done: number } | null;
  /** Estimated finish time; null until a few sessions were done. */
  etaAt: string | null;
  /** Why the import is paused, in words for the screen. */
  message: string | null;
}

/** Automatic saving of Claude Code and Codex conversations, as the screens show it. */
export interface AutoSaveStatus {
  isOn: boolean;
  lastSavedAt: string | null;
  /** Conversations that could not be saved yet: how many, since when, the latest cause and the gone page folder when that is it. */
  failure: { count: number; since: string; reason: string; folder: string | null } | null;
  /** False when no tool that can be saved (Claude Code, Codex, omp, pi) is connected. */
  hasConnectedTool: boolean;
  /** Connected profiles whose conversations it saves. */
  tools: string[];
  /** Connected profiles left to gbrain's own capture hooks. */
  toolsWithOwnHooks: string[];
}
