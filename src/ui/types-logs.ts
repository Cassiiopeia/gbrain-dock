// The part of EngineAdapter behind the log screen, the maintenance progress and the sessions overview.

import type { MaintenanceRun } from "../core/contract.ts";
import type { MaintenanceProgress } from "../core/maintenance-progress.ts";
import type { SessionCleanupPlan, SessionCleanupResult, SessionRestoreResult, SessionsOverview } from "../core/sessions-overview.ts";
import type { LogFileList } from "../logs/files.ts";
import type { LogPage } from "../logs/merge.ts";

export interface LogViewMethods {
  /** One page of the merged log: params are the query string of GET /logs/merged (limit, cursor, order, sources, level, since, until, q). */
  getMergedLogs(params: Record<string, string>): Promise<LogPage>;
  getLogFiles(): Promise<LogFileList>;
  /** Shows the logs folder in Explorer. */
  openLogsFolder(): Promise<{ opened: string }>;
  /** The newest ERROR in the logs since `since` (ISO; default the last 24 hours): the red dot of the log menu. */
  getLogProblem(since?: string): Promise<{ lastErrorAt: string | null }>;
  /** The support zip: logs, merged.log, settings and diagnostics, masked. */
  exportLogs(): Promise<{ filename: string; body: ReadableStream<Uint8Array> }>;
  /** The running maintenance run (or the last one) with its stages. */
  getMaintenanceProgress(): Promise<MaintenanceProgress>;
  /** Starts every step of the maintenance run now (the settings decide what each one does). */
  runMaintenance(): Promise<{ started: true }>;
  /** Stops the run in progress (the server is started again by itself); cancelled false when none runs. */
  cancelMaintenance(): Promise<{ cancelled: boolean }>;
  /** Summarizes again only the sessions the last summary failed on, in the background (the progress card follows it). */
  retrySummaryFailures(): Promise<MaintenanceRun>;
  /** The stored sessions: totals, counts per tool and one filtered page; params are the query string of GET /sessions (tool, from, to, state, q, offset, limit). */
  getSessions(params: Record<string, string>): Promise<SessionsOverview>;
  /** The stored sessions that are no conversation of a person (nothing is changed) and what a restore would put back. */
  getSessionCleanupPlan(): Promise<SessionCleanupPlan>;
  /** Soft-removes the planned sessions; gbrain keeps the pages for restoreHours. */
  keepSession(sessionId: string): Promise<SessionCleanupPlan>;
  cleanupSessions(): Promise<SessionCleanupResult>;
  /** Puts back the pages the cleanups inside the recovery window removed. */
  restoreSessionCleanup(): Promise<SessionRestoreResult>;
}
