// Engine API routes of the activity view: every long-running job as one list (GET /activity) and the stop of one (POST /activity/stop).
// Every value comes from state gbrain-dock keeps in memory or in small state files, so the dashboard can poll it every few seconds.

import { ok, DockError, type MaintenanceStatus, type QueueSnapshot } from "../core/contract.ts";
import type { ActivityItem } from "../core/contract-activity.ts";
import type { BackfillProgress } from "../core/contract-backfill.ts";
import type { GbrainUpdateState } from "../core/gbrain-update.ts";
import { buildProgress } from "../maintenance/progress.ts";
import { buildActivity, stopActivity } from "./activity.ts";
import type { ActivityActions, ActivityInputs } from "./activity-sources.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { SelfUpdateView } from "./self-update.ts";

/** The parts of the engine the activity view reads; an absent part is just not listed. */
export interface ActivityDeps {
  maintenance?: { status(): MaintenanceStatus; cancel(): boolean };
  backfill?: { getProgress(): BackfillProgress; stop(): boolean };
  queue: { snapshot(): QueueSnapshot };
  gbrainUpdate?: { status(): GbrainUpdateState };
  selfUpdate?: { snapshot(): SelfUpdateView };
}

/** Rows that went wrong are dropped from the list, not the whole list. */
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function collect(deps: ActivityDeps): ActivityInputs {
  return {
    maintenance: deps.maintenance ? attempt(() => buildProgress(deps.maintenance!.status())) : null,
    backfill: deps.backfill ? attempt(() => deps.backfill!.getProgress()) : null,
    queue: attempt(() => deps.queue.snapshot()),
    gbrainUpdate: deps.gbrainUpdate ? attempt(() => deps.gbrainUpdate!.status()) : null,
    selfUpdate: deps.selfUpdate ? attempt(() => deps.selfUpdate!.snapshot()) : null,
  };
}

// Two windows or a quick re-render read the same state; answer them from one read.
const CACHE_MS = 1000;

export function activityRoutes(deps: ActivityDeps): Record<string, RouteHandler> {
  const actions: ActivityActions = { cancelMaintenance: deps.maintenance ? () => deps.maintenance!.cancel() : undefined, stopBackfill: deps.backfill ? () => deps.backfill!.stop() : undefined };
  let cached: { at: number; items: ActivityItem[] } | null = null;
  return {
    "GET /activity": async () => {
      const now = Date.now();
      if (!cached || now - cached.at >= CACHE_MS) cached = { at: now, items: buildActivity(collect(deps), now) };
      return ok("activity", "status", { items: cached.items });
    },
    "POST /activity/stop": async (req) => {
      const request = await body<{ id?: unknown }>(req);
      if (typeof request.id !== "string") throw new DockError("bad_request", "id must be a string");
      const stopped = stopActivity(request.id, actions);
      cached = null;
      return ok("activity", stopped ? "stopping" : "idle", { stopped }, { apply: stopped });
    },
  };
}
