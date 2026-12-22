// Engine API routes of the cleanup of stored sessions that are no conversation of a person: the plan (GET), the removal and the restore (POST).
// Nothing is removed on its own: a removal starts only with POST /sessions/cleanup, and gbrain keeps the pages for 72 hours.

import type { AppLog } from "../core/app-log.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok } from "../core/contract.ts";
import { applyCleanup, planCleanup, restoreCleanup } from "../maintenance/session-cleanup.ts";
import { keepSession } from "../maintenance/session-keep.ts";
import { localMcp } from "../maintenance/mcp-local.ts";
import type { McpClient } from "../maintenance/mcp-client.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export interface SessionCleanupRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  fetch?: FetchLike;
  log?: AppLog;
  /** True while a maintenance run (import, embed, summaries) is going: a removal waits for it. */
  isMaintenanceRunning: () => boolean;
}

export function sessionCleanupRoutes(deps: SessionCleanupRouteDeps): Record<string, RouteHandler> {
  const writableMcp = async (ctx: Ctx): Promise<McpClient> => {
    if (deps.isMaintenanceRunning()) throw new DockError("already_running", "a maintenance run is going; try again when it has finished", "gbrain-dock maintenance");
    const mcp = await localMcp(ctx, ctx.config, deps.fetch);
    if (!mcp) throw new DockError("gbrain_unreachable", "no MCP token is stored, so gbrain cannot be reached", "gbrain-dock setup --apply");
    return mcp;
  };
  const log = (line: string) => deps.log?.info("sessions", line);

  return {
    "GET /sessions/cleanup": async () => ok("sessions cleanup", "plan", planCleanup(deps.requestCtx(false)), { next: "gbrain-dock sessions cleanup --apply" }),
    "POST /sessions/cleanup/keep": async (req) => {
      const { sessionId } = await body<{ sessionId?: unknown }>(req);
      if (typeof sessionId !== "string" || !sessionId) throw new DockError("bad_request", "body is { sessionId }");
      const ctx = deps.requestCtx(true);
      keepSession(ctx, sessionId);
      return ok("sessions keep", "applied", planCleanup(ctx), { apply: true });
    },
    "POST /sessions/cleanup": async () => {
      const ctx = deps.requestCtx(true);
      return ok("sessions cleanup", "applied", await applyCleanup(ctx, await writableMcp(ctx), log), { apply: true, next: "gbrain-dock sessions restore --apply  (puts them back, for 72 hours)" });
    },
    "POST /sessions/cleanup/restore": async () => {
      const ctx = deps.requestCtx(true);
      return ok("sessions restore", "applied", await restoreCleanup(ctx, await writableMcp(ctx), log), { apply: true });
    },
  };
}
