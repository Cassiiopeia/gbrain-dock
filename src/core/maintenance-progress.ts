import type { MaintenanceScope, MaintenanceRun } from "./contract.ts";

// Types of the maintenance progress view: the summary step's counters, the stages of a run and the recent captures.

export interface SummaryFailure {
  title: string;
  /** The raw error text. */
  reason: string;
  kind?: string;
  /** Absent on a failure of removing old raw pages, and on records written before the id was kept. */
  sessionId?: string;
  stamp?: string;
  /** One short Korean line and what to do (core/failure-reason.ts). */
  text?: string;
  hint?: string;
}

/** What the summarize step is doing, session by session (GET /maintenance/progress). */
export interface SummarizeProgress {
  provider: string;
  model: string;
  /** reading: collecting the session pages; summarizing: session by session; retention: removing old raw pages; done. */
  phase: "reading" | "summarizing" | "retention" | "done";
  startedAt: string;
  /** Sessions found; 0 until they are read. */
  total: number;
  /** Sessions handled so far (summarized + unchanged + failed); counts up one by one while summarizing. */
  done: number;
  summarized: number;
  /** Unchanged since the last summary, or gone from gbrain. */
  unchanged: number;
  failed: number;
  /** The session being summarized now. */
  current: { title: string } | null;
  /** One per failed session: the raw reason, its kind and the session (id and text stamp, to see later whether it is still failing). text and hint are filled in when the view is built. */
  failures: SummaryFailure[];
  /** Set when the run ended early because the model side kept failing; the rest of the sessions were left for later. */
  stoppedBy: { kind: string; message: string; action: string } | null;
  /** Sessions skipped because they failed on their own text several times (they retry when their text changes or on a manual run). */
  givenUp: number;
  /** Summaries written by the fallback model because the main one failed. */
  fallbackUsed: number;
  /** Worklog pages this run wrote (date and id open the page). */
  created: { date: string; id: string; title: string }[];
  /** Sessions whose raw pages were removed after the retention period. */
  pruned: number;
}

export type StageState = "pending" | "running" | "done" | "skipped" | "failed";

/** One stage of a maintenance run as the progress view shows it. */
export interface MaintenanceStage {
  id: "import" | "embed" | "summarize" | "retention";
  label: string;
  state: StageState;
  detail: string | null;
  /** The stage failed for a reason a rerun does not fix; `detail` says which. */
  isBlocked?: boolean;
}

/** One captured session of the recent-captures list. */
export interface CaptureItem {
  sessionId: string;
  /** When the newest page of the session was written to gbrain's content folder. */
  capturedAt: string;
  /** The AI tool that captured it (the folder under sessions/). */
  tool: string;
  title: string;
  cwd: string | null;
  isSummarized: boolean;
  /** summarized_by of the worklog page. */
  model: string | null;
  /** true: gbrain-dock wrote the page (see worklog-origin.json); false: another tool wrote it; null: not summarized. */
  isMadeByDock: boolean | null;
  worklog: { date: string; id: string } | null;
}

/** GET /maintenance/progress: the running run, or the last one, with its stages. */
export interface MaintenanceProgress {
  isRunning: boolean;
  run: MaintenanceRun | null;
  stages: MaintenanceStage[];
  /** Screens the run above did not work for, with their own last run. */
  kept?: Partial<Record<MaintenanceScope, MaintenanceProgress>>;
}
