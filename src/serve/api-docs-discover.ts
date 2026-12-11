// Engine API routes of the document folder discovery: start (POST), progress and result (GET), cancel (DELETE).
// The job proposes folders only; adding them to config.docsFolders stays a separate, explicit action of the user.

import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import { createDocDiscover, type DocDiscover } from "../maintenance/doc-discover.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export interface DocsDiscoverRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  fetch?: FetchLike;
  /** The job service (tests pass one with their own budgets and roots). */
  discover?: DocDiscover;
}

export function docsDiscoverRoutes(deps: DocsDiscoverRouteDeps): Record<string, RouteHandler> {
  const discover = deps.discover ?? createDocDiscover({ requestCtx: () => deps.requestCtx(false), fetch: deps.fetch });
  return {
    "POST /docs/discover": async (req) => {
      const request = await body<{ ai?: unknown }>(req);
      if (request.ai !== undefined && typeof request.ai !== "boolean") throw new DockError("bad_request", "ai must be true or false");
      return ok("docs discover", "started", discover.start({ ai: request.ai }), { apply: false });
    },
    "GET /docs/discover": async () => ok("docs discover", "status", discover.view()),
    "POST /docs/discover/retry-ai": async () => ok("docs discover", "started", discover.retryAi(), { apply: false }),
    "DELETE /docs/discover": async () => ok("docs discover", "cancelled", discover.cancel(), { apply: false }),
  };
}
