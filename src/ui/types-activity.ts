// The part of EngineAdapter behind the dashboard's activity section: every long-running job as one list, and a stop of one.

import type { ActivitySnapshot } from "../core/contract-activity.ts";

export interface ActivityViewMethods {
  getActivity(): Promise<ActivitySnapshot>;
  /** Stops the job of the row with this id; stopped is false when it was not running any more. */
  stopActivity(id: string): Promise<{ stopped: boolean }>;
}
