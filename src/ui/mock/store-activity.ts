// Mock activity list for the dev server (--mock): the import of past conversations (which advances with time) through the same registry the engine uses.

import { buildActivity, stopActivity } from "../../serve/activity.ts";
import type { ActivityInputs } from "../../serve/activity-sources.ts";
import type { ActivityViewMethods } from "../types-activity.ts";
import type { BackfillViewMethods } from "../types-backfill.ts";

export function mockActivityMethods(backfill: Pick<BackfillViewMethods, "getBackfillProgress" | "stopBackfill">, now: () => number = Date.now): ActivityViewMethods {
  return {
    async getActivity() {
      const inputs: ActivityInputs = { maintenance: null, backfill: await backfill.getBackfillProgress(), queue: null, gbrainUpdate: null, selfUpdate: null };
      return { items: buildActivity(inputs, now()) };
    },
    async stopActivity(id) {
      const stopped = stopActivity(id, { stopBackfill: () => (void backfill.stopBackfill(), true) });
      return { stopped };
    },
  };
}
