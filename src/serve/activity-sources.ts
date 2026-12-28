// The registry of what the activity view lists. A source reads the state gbrain-dock already keeps in memory or in its state
// files (never gbrain's database) and returns zero or more rows; adding one is a function here plus one line in ACTIVITY_SOURCES.

import type { ActivityItem, ActivityState } from "../core/contract-activity.ts";
import type { BackfillProgress } from "../core/contract-backfill.ts";
import type { QueueJob, QueueSnapshot } from "../core/contract.ts";
import type { GbrainUpdateState } from "../core/gbrain-update.ts";
import type { MaintenanceProgress, MaintenanceStage, StageState } from "../core/maintenance-progress.ts";
import { labels, m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import type { SelfUpdateView } from "./self-update.ts";

/** What the sources read, collected once per request; null when this engine has no such part. */
export interface ActivityInputs {
  maintenance: MaintenanceProgress | null;
  backfill: BackfillProgress | null;
  queue: QueueSnapshot | null;
  gbrainUpdate: GbrainUpdateState | null;
  selfUpdate: SelfUpdateView | null;
}

/** What a stop does; a part that is absent cannot be stopped. */
export interface ActivityActions {
  /** Ends the running maintenance run (index, embedding and summaries are steps of it). */
  cancelMaintenance?: () => boolean;
  stopBackfill?: () => boolean;
}

export interface ActivitySource {
  id: string;
  /** `now`: epoch ms of this request. */
  read(inputs: ActivityInputs, now: number): ActivityItem[];
  /** Absent: the rows of this source have no stop button. */
  stop?(actions: ActivityActions): boolean;
}

const item = (id: string, label: string, state: ActivityState, view: string | null, rest: Partial<ActivityItem> = {}): ActivityItem => ({
  id,
  label,
  state,
  done: null,
  total: null,
  unit: null,
  startedAt: null,
  finishedAt: null,
  etaAt: null,
  detail: null,
  canStop: false,
  view,
  ...rest,
});

/** How long a finished or failed row stays on the list. */
export const RECENT_MS = 10 * 60_000;

const isRecent = (at: string | null, now: number) => at !== null && now - Date.parse(at) < RECENT_MS;
const isActive = (state: ActivityState) => state === "running" || state === "queued";
const count = (value: number) => value.toLocaleString("ko-KR");

// maintenance run: one stage of it per source

const STAGE_STATE: Record<StageState, ActivityState | null> = { pending: "queued", running: "running", done: "done", failed: "failed", skipped: null };

/** A stage of the running (or last) maintenance run as a row; `numbers` adds the counts the stage has. */
function stageSource(id: string, labelKey: string, stageId: MaintenanceStage["id"], view: string, numbers: (run: NonNullable<MaintenanceProgress["run"]>, stage: MaintenanceStage) => Partial<ActivityItem>): ActivitySource {
  return {
    id,
    stop: (actions) => actions.cancelMaintenance?.() ?? false,
    read({ maintenance }) {
      const run = maintenance?.run;
      const stage = maintenance?.stages.find((candidate) => candidate.id === stageId);
      const state = stage ? STAGE_STATE[stage.state] : null;
      if (!run || !stage || !state) return [];
      return [item(id, m(labelKey), state, view, { startedAt: run.startedAt, finishedAt: state === "done" || state === "failed" ? run.finishedAt : null, canStop: isActive(state) && !run.cancelled, ...numbers(run, stage) })];
    },
  };
}

const docIndex = stageSource("index", "activity.index", "import", "folders", (run, stage) => {
  const steps = run.steps.filter((step) => step.name === "import");
  const total = Math.max(run.importing?.length ?? 0, steps.length);
  return { done: total ? steps.filter((step) => step.result !== "running").length : null, total: total || null, unit: m("activity.unit.folders"), detail: stage.state === "failed" ? stage.detail : null };
});

const embedding = stageSource("embed", "activity.embed", "embed", "folders", (run, stage) => {
  const progress = run.steps.find((step) => step.name === "embed")?.progress;
  return { done: progress?.done ?? null, total: progress?.total ?? null, unit: m("activity.unit.items"), etaAt: progress?.etaAt ?? null, detail: stage.state === "failed" ? stage.detail : progress ? m("activity.remaining", { count: count(progress.total - progress.done) }) : null };
});

const sessionSummary = stageSource("summary", "activity.summary", "summarize", "sessions", (run, stage) => {
  const summary = run.summarize;
  const detail = stage.state === "failed" ? stage.detail : summary?.failed ? m("activity.failed", { count: summary.failed }) : null;
  return summary && summary.total ? { done: summary.done, total: summary.total, unit: m("activity.unit.sessions"), detail } : { detail };
});

// import of past conversations

const backfill: ActivitySource = {
  id: "backfill",
  stop: (actions) => actions.stopBackfill?.() ?? false,
  read({ backfill: progress }) {
    if (!progress) return [];
    // While only the failures are tried again the row counts those, not the whole import.
    const retry = progress.retry;
    const base = { done: retry ? retry.done : progress.total ? progress.done : null, total: retry ? retry.total : progress.total || null, unit: m("activity.unit.sessions"), startedAt: progress.startedAt, etaAt: progress.etaAt };
    const label = m("activity.backfill");
    switch (progress.state) {
      case "running":
        return [item("backfill", label, "running", "sessions", { ...base, canStop: true, detail: retry ? m("activity.backfillRetry") : progress.failed ? m("activity.failed", { count: progress.failed }) : null })];
      case "stopping":
        return [item("backfill", label, "running", "sessions", { ...base, detail: m("activity.stopping") })];
      case "paused":
        return [item("backfill", label, "queued", "sessions", { ...base, canStop: true, detail: progress.message })];
      case "failed":
        return [item("backfill", label, "failed", "sessions", { ...base, finishedAt: progress.finishedAt, detail: progress.message })];
      case "done":
        return [item("backfill", label, "done", "sessions", { ...base, finishedAt: progress.finishedAt, detail: progress.failed ? m("activity.failed", { count: progress.failed }) : null })];
      default:
        return [];
    }
  },
};

// updates

/** The steps of a gbrain update after it is queued, in order: the bar counts the finished ones. */
const GBRAIN_PHASES = ["backup", "install", "migrate", "start", "verify", "harness"];
const PHASE_TEXT: Record<string, string> = labels({ queued: "activity.phase.queued", backup: "activity.phase.backup", install: "activity.phase.install", migrate: "activity.phase.migrate", start: "activity.phase.start", verify: "activity.phase.verify", harness: "activity.phase.harness", restore: "activity.phase.restore", done: "activity.phase.done" });

const gbrainUpdate: ActivitySource = {
  id: "gbrain-update",
  read({ gbrainUpdate: state }, now) {
    if (!state) return [];
    const progress = state.inProgress;
    if (progress) {
      const label = progress.action === "rollback" ? m("activity.gbrainRollback") : m("activity.gbrainUpdate");
      const index = GBRAIN_PHASES.indexOf(progress.phase);
      return [item("gbrain-update", label, progress.phase === "queued" ? "queued" : "running", "update", { startedAt: progress.startedAt, done: index >= 0 ? index : null, total: index >= 0 ? GBRAIN_PHASES.length : null, detail: PHASE_TEXT[progress.phase] ?? progress.phase })];
    }
    const last = state.lastResult;
    if (last && isRecent(last.at, now)) {
      const label = last.action === "rollback" ? m("activity.gbrainRollback") : m("activity.gbrainUpdate");
      if (last.state === "updated" || last.state === "rollback_done") return [item("gbrain-update", label, "done", "update", { finishedAt: last.at, detail: last.to?.version ?? null })];
      return [item("gbrain-update", label, "failed", "update", { finishedAt: last.at, detail: last.error })];
    }
    if (state.updateAvailable && state.autoUpdate) return [item("gbrain-update", m("activity.gbrainUpdate"), "queued", "update", { detail: state.autoHold ? m("activity.hold", { reason: state.autoHoldSaid ?? state.autoHold }) : `${state.latest?.version ?? ""} ${state.deferred ? m("activity.deferred") : m("activity.waiting")}`.trim() })];
    return [];
  },
};

const SELF_PHASE_TEXT: Record<string, string> = labels({ downloading: "activity.self.downloading", waiting_queue: "activity.self.waiting", swapping: "activity.self.swapping", stopping: "activity.self.stopping", restarting: "activity.self.restarting" });

const selfUpdate: ActivitySource = {
  id: "gbrain-dock-update",
  read({ selfUpdate: view }, now) {
    if (!view) return [];
    const label = m("activity.selfUpdate", { product: DISPLAY_NAME });
    if (view.phase === "failed") return [item("gbrain-dock-update", label, "failed", "update", { startedAt: view.startedAt, detail: view.error })];
    if (view.phase !== "idle") return [item("gbrain-dock-update", label, view.phase === "waiting_queue" ? "queued" : "running", "update", { startedAt: view.startedAt, detail: SELF_PHASE_TEXT[view.phase] ?? view.message })];
    const last = view.last;
    if (last && isRecent(last.finishedAt, now)) return [item("gbrain-dock-update", label, last.outcome === "updated" ? "done" : "failed", "update", { startedAt: last.startedAt, finishedAt: last.finishedAt, detail: last.outcome === "updated" ? last.runningVersion : last.error })];
    const auto = view.auto;
    if (auto?.auto && auto.availableVersion) return [item("gbrain-dock-update", label, "queued", "update", { detail: auto.hold ? m("activity.hold", { reason: auto.hold.said ?? auto.hold.reason }) : `${auto.availableVersion} ${auto.deferred ? m("activity.deferred") : m("activity.waiting")}` })];
    return [];
  },
};

/** Queue jobs another source already shows with its own numbers. */
const OWNED_KINDS = new Set<QueueJob["kind"]>(["maintenance", "summarize", "import", "gbrain_upgrade", "self_update"]);
const QUEUE_LABEL: Partial<Record<QueueJob["kind"], string>> = labels({ restart: "activity.queue.restart", auth_token: "activity.queue.authToken" });

/** Job labels stay English for the log and `busy` answers; the dashboard says them by this table, and shows none it lacks. */
const JOB_TEXT: Record<string, string> = labels({
  "back up the brain": "activity.job.backup", "undo an unfinished restore or move": "activity.job.undo", "restore a backup": "activity.job.restore", "gbrain-dock brain restore": "activity.job.restore",
  "copy brain": "activity.job.copy", "check the move to PostgreSQL": "activity.job.checkMove", "link pages": "activity.job.link", "connect the moved brain": "activity.job.connect",
  "install chat model": "activity.job.chatModel", "install embedding model": "activity.job.embeddingModel", "install Ollama": "activity.job.ollama",
});
const jobText = (label: string): string | null => JOB_TEXT[label] ?? (label.startsWith("embedding:") ? m("activity.job.embedding") : null);

const queue: ActivitySource = {
  id: "queue",
  read({ queue: snapshot }) {
    if (!snapshot) return [];
    const jobs = [...(snapshot.running ? [snapshot.running] : []), ...snapshot.queued].filter((job) => !OWNED_KINDS.has(job.kind));
    return jobs.map((job) => item(`queue:${job.id}`, QUEUE_LABEL[job.kind] ?? m("activity.queue.job"), job.state === "running" ? "running" : "queued", null, { startedAt: job.state === "running" ? job.createdAt : null, detail: QUEUE_LABEL[job.kind] ? null : jobText(job.label) }));
  },
};

/** Registration order is the order of the rows within a state. */
export const ACTIVITY_SOURCES: ActivitySource[] = [backfill, docIndex, embedding, sessionSummary, gbrainUpdate, selfUpdate, queue];
