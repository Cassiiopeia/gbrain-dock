// Engine API routes of the team brains: the list, connect, on/off, remove and one search over local and team brains.

import { issueKey, readAccess, replaceKey, revokeKey, type KeyRequest } from "../brains/admin.ts";
import { connectBrain, listBrains, removeBrain, searchBrains, setBrainEnabled, type NewBrain } from "../brains/brains.ts";
import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export function brainRoutes(deps: { requestCtx: (apply: boolean) => Ctx; fetch?: FetchLike }): Record<string, RouteHandler> {
  return {
    "GET /brains": async () => ok("team", "status", { brains: listBrains(deps.requestCtx(false)) }),
    "POST /brains": async (req) => ok("team", "applied", await connectBrain(deps.requestCtx(true), await body<NewBrain>(req), deps.fetch), { apply: true }),
    "POST /brains/enabled": async (req) => {
      const request = await body<{ id: string; enabled: boolean }>(req);
      return ok("team", "applied", setBrainEnabled(deps.requestCtx(true), request.id, request.enabled === true), { apply: true });
    },
    "POST /brains/remove": async (req) => {
      const { id } = await body<{ id: string }>(req);
      removeBrain(deps.requestCtx(true), id);
      return ok("team", "applied", { removed: id }, { apply: true });
    },
    "GET /brains/access": async (_req, url) => ok("team", "status", await readAccess(deps.requestCtx(false), url.searchParams.get("id") ?? "", deps.fetch)),
    "POST /brains/keys": async (req) => {
      const { id, replace, ...request } = await body<KeyRequest & { id: string; replace?: string }>(req);
      const ctx = deps.requestCtx(true);
      return ok("team", "applied", await (replace ? replaceKey(ctx, id, replace, request, deps.fetch) : issueKey(ctx, id, request, deps.fetch)), { apply: true });
    },
    "POST /brains/keys/revoke": async (req) => {
      const { id, keyId } = await body<{ id: string; keyId: string }>(req);
      await revokeKey(deps.requestCtx(true), id, keyId, deps.fetch);
      return ok("team", "applied", { revoked: keyId }, { apply: true });
    },
    "GET /brains/search": async (_req, url) => {
      const ids = url.searchParams.get("brains");
      return ok("team", "status", await searchBrains(deps.requestCtx(false), url.searchParams.get("q") ?? "", ids === null ? undefined : ids.split(",").filter(Boolean), deps.fetch));
    },
  };
}
