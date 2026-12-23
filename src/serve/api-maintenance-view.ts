// Engine API routes the summary and sessions screens read: the progress of a maintenance run, the recent captures and the sessions overview.

import type { Ctx } from "../core/context.ts";
import { ok, type MaintenanceStatus } from "../core/contract.ts";
import { autoSaveStatus } from "../maintenance/auto-save-targets.ts";
import { listRecentCaptures } from "../maintenance/captures.ts";
import { buildProgress } from "../maintenance/progress.ts";
import { buildSessionsOverview } from "../maintenance/sessions-overview.ts";
import type { SessionsQuery } from "../core/sessions-overview.ts";
import type { RouteHandler } from "./api-system.ts";
import type { JobSummary } from "./job-log.ts";

export interface MaintenanceViewDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** The maintenance runner's status; throws not_implemented without a runner. */
  status: () => MaintenanceStatus;
  /** Stops the run in progress; false when none runs. */
  cancel: () => boolean;
  /** The newest failed or partial background job, shown in the run history. */
  latestFailedJob: () => JobSummary | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function sessionsQuery(url: URL): SessionsQuery {
  const param = (name: string) => url.searchParams.get(name)?.trim() || undefined;
  const state = param("state");
  const day = (name: string) => {
    const value = param(name);
    return value && DAY.test(value) ? value : undefined;
  };
  return {
    tool: param("tool"),
    from: day("from"),
    to: day("to"),
    state: state === "summarized" || state === "pending" ? state : "all",
    q: param("q"),
    offset: Number(url.searchParams.get("offset")) || 0,
    limit: Number(url.searchParams.get("limit")) || undefined,
  };
}

export function maintenanceViewRoutes(deps: MaintenanceViewDeps): Record<string, RouteHandler> {
  return {
    "GET /maintenance/progress": async () => ok("maintenance", "status", { ...buildProgress(deps.status()), failedJob: deps.latestFailedJob() }),
    "POST /maintenance/cancel": async () => (deps.cancel() ? ok("maintenance", "cancelling", { cancelled: true }, { apply: true }) : ok("maintenance", "idle", { cancelled: false })),
    "GET /captures/recent": async (_req, url) => {
      const limit = Number(url.searchParams.get("limit"));
      return ok("captures", "status", listRecentCaptures(deps.requestCtx(false), limit > 0 ? Math.min(limit, 200) : 20));
    },
    "GET /captures/auto-save": async () => ok("captures", "status", await autoSaveStatus(deps.requestCtx(false))),
    "GET /sessions": async (_req, url) => ok("sessions", "status", buildSessionsOverview(deps.requestCtx(false), sessionsQuery(url))),
  };
}
