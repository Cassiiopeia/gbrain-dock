// The activity list: the rows of every registered source (activity-sources.ts) that are worth showing now.

import { DockError } from "../core/contract.ts";
import type { ActivityItem, ActivityState } from "../core/contract-activity.ts";
import { ACTIVITY_SOURCES, RECENT_MS, type ActivityActions, type ActivityInputs } from "./activity-sources.ts";

const ORDER: Record<ActivityState, number> = { running: 0, queued: 1, failed: 2, done: 3 };

/** The rows to show: what runs or waits, and what ended in the last RECENT_MS (a row without an end time belongs to a run still going). */
export function buildActivity(inputs: ActivityInputs, now: number): ActivityItem[] {
  const rows = ACTIVITY_SOURCES.flatMap((source) => {
    try {
      return source.read(inputs, now);
    } catch {
      // A source that fails drops its own rows, not the list.
      return [];
    }
  });
  const shown = rows.filter((row) => row.state === "running" || row.state === "queued" || row.finishedAt === null || now - Date.parse(row.finishedAt) < RECENT_MS);
  return shown.sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}

/** Stops what the row with this id is doing; false when its source has no stop or nothing runs. */
export function stopActivity(id: string, actions: ActivityActions): boolean {
  const source = ACTIVITY_SOURCES.find((candidate) => candidate.id === id);
  if (!source) throw new DockError("bad_request", `no activity ${id}`);
  return source.stop?.(actions) ?? false;
}
