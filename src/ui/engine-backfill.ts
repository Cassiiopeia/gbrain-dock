// The "import past conversations" screens of the UI over the engine API.

import type { BackfillPreview, BackfillProgress } from "../core/contract-backfill.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { BackfillViewMethods } from "./types-backfill.ts";

export function backfillMethods(calls: EngineCalls): BackfillViewMethods {
  return {
    getBackfillPreview: (params = {}) => {
      const query = new URLSearchParams();
      for (const id of params.profiles ?? []) query.append("profile", id);
      if (params.from) query.set("from", params.from);
      if (params.to) query.set("to", params.to);
      return calls.call<BackfillPreview>("GET", `/backfill/preview?${query.toString()}`);
    },
    startBackfill: (request) => calls.call<BackfillProgress>("POST", "/backfill/start", request),
    retryBackfillFailures: () => calls.call<BackfillProgress>("POST", "/backfill/retry", {}),
    getBackfillProgress: () => calls.call<BackfillProgress>("GET", "/backfill/progress"),
    stopBackfill: () => calls.call<BackfillProgress>("POST", "/backfill/stop"),
  };
}
