// Engine API routes of the team brains: the list, connect, on/off, remove, one search over local and team brains, browsing the newest pages of one team brain, one team page in full.

import { issueKey, readAccess, replaceKey, revokeKey, type KeyRequest } from "../brains/admin.ts";
import { browseBrain, connectBrain, isJoinOnly, listBrains, readBrainPage, removeBrain, searchBrains, setBrainEnabled, setBrainTools, type NewBrain } from "../brains/brains.ts";
import { acceptInvite, createInvite, parseInvite, type InviteRequest } from "../brains/invite.ts";
import { planTeamTools, syncTeamTools } from "../brains/tools.ts";
import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export function brainRoutes(deps: { requestCtx: (apply: boolean) => Ctx; fetch?: FetchLike }): Record<string, RouteHandler> {
  return {
    "GET /brains": async () => {
      const ctx = deps.requestCtx(false);
      return ok("team", "status", { brains: listBrains(ctx), isJoinOnly: isJoinOnly(ctx) });
    },
    "POST /brains": async (req) => ok("team", "applied", await connectBrain(deps.requestCtx(true), await body<NewBrain>(req), deps.fetch), { apply: true }),
    "POST /brains/enabled": async (req) => {
      const request = await body<{ id: string; enabled: boolean }>(req);
      const ctx = deps.requestCtx(true);
      const brain = setBrainEnabled(ctx, request.id, request.enabled === true);
      await syncTeamTools(ctx);
      return ok("team", "applied", brain, { apply: true });
    },
    "GET /brains/tools": async (_req, url) =>
      ok("team", "plan", { changes: await planTeamTools(deps.requestCtx(false), { id: url.searchParams.get("id") ?? "", tools: url.searchParams.get("tools") === "true" }) }),
    "POST /brains/tools": async (req) => {
      const request = await body<{ id: string; tools: boolean }>(req);
      const ctx = deps.requestCtx(true);
      setBrainTools(ctx, request.id, request.tools === true);
      return ok("team", "applied", { changes: await syncTeamTools(ctx, { isOffering: request.tools === true }) }, { apply: true });
    },
    "POST /brains/remove": async (req) => {
      const { id } = await body<{ id: string }>(req);
      const ctx = deps.requestCtx(true);
      removeBrain(ctx, id);
      await syncTeamTools(ctx);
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
    "POST /brains/invite": async (req) => {
      const { id, ...request } = await body<InviteRequest & { id: string }>(req);
      return ok("team", "applied", await createInvite(deps.requestCtx(true), id, request, deps.fetch), { apply: true });
    },
    // Shows where an invite leads before joining; the key stays out of the answer.
    "POST /brains/invite/check": async (req) => {
      const { name, url } = parseInvite((await body<{ text?: unknown }>(req)).text);
      return ok("team", "plan", { name, url });
    },
    "POST /brains/invite/accept": async (req) => {
      const request = await body<{ text?: unknown; device?: string }>(req);
      return ok("team", "applied", await acceptInvite(deps.requestCtx(true), request.text, { device: request.device, fetch: deps.fetch }), { apply: true });
    },
    "GET /brains/browse": async (_req, url) => {
      const query = Object.fromEntries(url.searchParams);
      return ok("team", "status", await browseBrain(deps.requestCtx(false), query.id ?? "", query, deps.fetch));
    },
    "GET /brains/page": async (_req, url) => {
      const query = url.searchParams;
      return ok("team", "status", await readBrainPage(deps.requestCtx(false), query.get("id") ?? "", query.get("slug") ?? "", query.get("source") ?? "default", deps.fetch));
    },
    "GET /brains/search": async (_req, url) => {
      const ids = url.searchParams.get("brains");
      return ok("team", "status", await searchBrains(deps.requestCtx(false), url.searchParams.get("q") ?? "", ids === null ? undefined : ids.split(",").filter(Boolean), deps.fetch));
    },
  };
}
