// Routes of the summary and sessions screens: the maintenance progress, its cancel, and the sessions overview.
// Returns the data to answer with, or undefined when the request is not one of them.

import type { EngineAdapter } from "./types.ts";

export async function summaryRoute(api: EngineAdapter, method: string, pathname: string, query: URLSearchParams, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/maintenance/progress":
      return { data: await api.getMaintenanceProgress() };
    case "POST /api/maintenance/run":
      await readBody<Record<string, never>>();
      return { data: await api.runMaintenance() };
    case "POST /api/maintenance/cancel":
      await readBody<Record<string, never>>();
      return { data: await api.cancelMaintenance() };
    case "POST /api/maintenance/retry-failed":
      await readBody<Record<string, never>>();
      return { data: await api.retrySummaryFailures() };
    case "POST /api/capture/summarize":
      await readBody<Record<string, never>>();
      return { data: await api.runSummarize() };
    case "GET /api/sessions":
      return { data: await api.getSessions(Object.fromEntries(query)) };
    case "GET /api/sessions/cleanup":
      return { data: await api.getSessionCleanupPlan() };
    case "POST /api/sessions/cleanup/keep":
      return { data: await api.keepSession((await readBody<{ sessionId: string }>()).sessionId) };
    case "POST /api/sessions/cleanup":
      await readBody<Record<string, never>>();
      return { data: await api.cleanupSessions() };
    case "POST /api/sessions/cleanup/restore":
      await readBody<Record<string, never>>();
      return { data: await api.restoreSessionCleanup() };
    default:
      return undefined;
  }
}
