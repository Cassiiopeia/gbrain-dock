// The log view, the maintenance progress and the sessions overview of the UI over the engine API.

import type { MaintenanceRun } from "../core/contract.ts";
import type { MaintenanceProgress } from "../core/maintenance-progress.ts";
import type { SessionCleanupPlan, SessionCleanupResult, SessionRestoreResult, SessionsOverview } from "../core/sessions-overview.ts";
import type { LogFileList } from "../logs/files.ts";
import type { LogPage } from "../logs/merge.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { LogViewMethods } from "./types-logs.ts";

export type LogMethods = LogViewMethods;

export function logMethods(calls: EngineCalls): LogMethods {
  return {
    getMergedLogs: (params) => calls.call<LogPage>("GET", `/logs/merged?${new URLSearchParams(params).toString()}`),
    getLogFiles: () => calls.call<LogFileList>("GET", "/logs/files"),
    openLogsFolder: () => calls.call<{ opened: string }>("POST", "/logs/open", {}),
    getLogProblem: (since) => calls.call<{ lastErrorAt: string | null }>("GET", `/logs/problem${since ? `?since=${encodeURIComponent(since)}` : ""}`),
    async exportLogs() {
      const response = await calls.download("POST", "/logs/export");
      const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "logs.zip";
      return { filename, body: response.body ?? new Response("").body! };
    },
    getMaintenanceProgress: () => calls.call<MaintenanceProgress>("GET", "/maintenance/progress"),
    runMaintenance: async () => {
      await calls.call("POST", "/maintenance/run", {});
      return { started: true };
    },
    cancelMaintenance: () => calls.call<{ cancelled: boolean }>("POST", "/maintenance/cancel", {}),
    retrySummaryFailures: () => calls.call<MaintenanceRun>("POST", "/summarize/retry-failed", {}),
    getSessions: (params) => calls.call<SessionsOverview>("GET", `/sessions?${new URLSearchParams(params).toString()}`),
    getSessionCleanupPlan: () => calls.call<SessionCleanupPlan>("GET", "/sessions/cleanup"),
    keepSession: (sessionId) => calls.call<SessionCleanupPlan>("POST", "/sessions/cleanup/keep", { sessionId }),
    cleanupSessions: () => calls.call<SessionCleanupResult>("POST", "/sessions/cleanup", {}),
    restoreSessionCleanup: () => calls.call<SessionRestoreResult>("POST", "/sessions/cleanup/restore", {}),
  };
}

