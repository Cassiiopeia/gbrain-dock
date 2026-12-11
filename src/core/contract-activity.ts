// Types of the activity view (GET /activity, POST /activity/stop): everything long-running gbrain-dock does, as one list.

/** running: working now; queued: waiting for its turn or for a condition; done / failed: finished a short while ago. */
export type ActivityState = "running" | "queued" | "done" | "failed";

export interface ActivityItem {
  /** The id of the activity source that made it; a source with several rows adds ":<key>". */
  id: string;
  label: string;
  state: ActivityState;
  /** Both set: a bar with numbers; otherwise a bar without a known end. */
  done: number | null;
  total: number | null;
  /** What done and total count, e.g. "sessions"; shown after the numbers. */
  unit: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Estimated finish time, when the source knows it. */
  etaAt: string | null;
  /** One short line: what is left, the reason it waits or why it failed. */
  detail: string | null;
  /** POST /activity/stop with this id ends it. */
  canStop: boolean;
  /** The UI screen that shows more about it. */
  view: string | null;
}

export interface ActivitySnapshot {
  items: ActivityItem[];
}
