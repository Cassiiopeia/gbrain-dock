// Engine API routes of admin mode (ADMIN_ROUTES). All but the connection itself refuse with admin_off on a PC without
// a management connection. Changes are applied directly; a screen asks for confirmation before it calls them.

import { adminMode, connectAdmin, disconnectAdmin, openAdminBackend } from "../admin/connection.ts";
import { OPERATIONS, type AdminInput, type OperationName } from "../admin/operations.ts";
import type { TeamCreation } from "../core/contract-admin.ts";
import { fail, ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

const ROUTES: Record<string, OperationName> = {
  "GET /admin/server": "server",
  "GET /admin/config": "config",
  "POST /admin/server/control": "control",
  "POST /admin/server/dashboard": "dashboard",
  "GET /admin/server/logs": "logs",
  "GET /admin/teams": "teams",
  "POST /admin/teams": "teamCreate",
  "POST /admin/teams/restart": "teamRestart",
  "GET /admin/teams/logs": "teamLogs",
  "GET /admin/tokens": "tokens",
  "POST /admin/tokens": "tokenCreate",
  "POST /admin/tokens/revoke": "tokenRevoke",
  "GET /admin/members": "members",
  "POST /admin/members": "memberAdd",
  "POST /admin/members/edit": "memberEdit",
  "POST /admin/members/end": "memberEnd",
  "GET /admin/keys": "keys",
  "GET /admin/keys/unrecorded": "unrecordedTokens",
  "POST /admin/keys": "keyIssue",
  "POST /admin/keys/link": "keyLink",
  "POST /admin/keys/reveal": "keyReveal",
  "POST /admin/keys/revoke": "keyRevoke",
};

/** A team store that stopped half way is a failure that still has to hand over the new account's password. */
export function adminResult(name: OperationName, data: unknown): CommandResult {
  const creation = name === "teamCreate" ? (data as TeamCreation) : null;
  if (creation && !creation.created) return { ...fail("admin", new DockError("admin_team_incomplete", creation.error ?? "")), data };
  const { change } = OPERATIONS[name];
  return ok("admin", change ? "applied" : "status", data, { apply: change });
}

export function adminRoutes(deps: { requestCtx: (apply: boolean) => Ctx; fetch?: FetchLike }): Record<string, RouteHandler> {
  const routes: Record<string, RouteHandler> = {
    "GET /admin": async () => ok("admin", "status", adminMode(deps.requestCtx(false))),
    "POST /admin/connect": async (req) => {
      const request = await body<{ url?: unknown; key?: unknown }>(req);
      const input = { url: String(request.url ?? ""), key: String(request.key ?? "") };
      return ok("admin", "applied", await connectAdmin(deps.requestCtx(true), input, deps.fetch), { apply: true });
    },
    "POST /admin/disconnect": async () => ok("admin", "applied", disconnectAdmin(deps.requestCtx(true)), { apply: true }),
  };
  for (const [route, name] of Object.entries(ROUTES)) {
    routes[route] = async (req, url) => {
      const input: AdminInput = req.method === "GET" ? Object.fromEntries(url.searchParams) : await body<AdminInput>(req);
      const backend = await openAdminBackend(deps.requestCtx(OPERATIONS[name].change), deps.fetch);
      return adminResult(name, await OPERATIONS[name].prepare(backend, input).run());
    };
  }
  return routes;
}
