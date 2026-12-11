// Engine API routes of "import past conversations": what an import would add (GET /backfill/preview), start, retry of the failed ones, progress and stop.
// Nothing runs on its own: an import starts only with POST /backfill/start naming the profiles to take.

import { ok, DockError } from "../core/contract.ts";
import type { BackfillStartRequest } from "../core/contract-backfill.ts";
import type { BackfillService } from "../maintenance/backfill.ts";
import { body, type RouteHandler } from "./api-system.ts";

export type BackfillApi = Pick<BackfillService, "preview" | "start" | "retryFailed" | "stop" | "getProgress">;

export function backfillRoutes(service: () => BackfillApi): Record<string, RouteHandler> {
  return {
    "GET /backfill/preview": async (_req, url) => {
      const profileIds = url.searchParams.getAll("profile");
      return ok("backfill", "status", await service().preview({ profileIds: profileIds.length ? profileIds : undefined, from: url.searchParams.get("from"), to: url.searchParams.get("to") }));
    },
    "POST /backfill/start": async (req) => {
      const request = await body<BackfillStartRequest>(req);
      if (!Array.isArray(request.profileIds)) throw new DockError("bad_request", "profileIds must be a list of profile ids");
      return ok("backfill", "started", await service().start(request), { apply: true });
    },
    "POST /backfill/retry": async () => ok("backfill", "started", await service().retryFailed(), { apply: true }),
    "GET /backfill/progress": async () => ok("backfill", "status", service().getProgress()),
    "POST /backfill/stop": async () => {
      const wasRunning = service().stop();
      return ok("backfill", wasRunning ? "stopping" : "up_to_date", service().getProgress(), { apply: wasRunning });
    },
  };
}
