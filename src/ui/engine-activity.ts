// The dashboard's activity section over the engine API.

import type { ActivitySnapshot } from "../core/contract-activity.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { ActivityViewMethods } from "./types-activity.ts";

export function activityMethods(calls: EngineCalls): ActivityViewMethods {
  return {
    getActivity: () => calls.call<ActivitySnapshot>("GET", "/activity"),
    stopActivity: (id) => calls.call<{ stopped: boolean }>("POST", "/activity/stop", { id }),
  };
}
