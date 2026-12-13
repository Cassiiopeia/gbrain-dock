// gbrain-dock admin                                          is admin mode on, and for which server
// gbrain-dock admin connect --url <u> --key-stdin [--apply]  the management key is read from stdin, never from an argument
// gbrain-dock admin disconnect [--apply]
// gbrain-dock admin server [start|stop|restart|logs|dashboard]  |  admin config
// gbrain-dock admin team|token|member|key <action> [...]     changes are planned unless --apply is given

import { adminMode, connectAdmin, disconnectAdmin, managementAddress, openAdminBackend } from "../admin/connection.ts";
import { OPERATIONS, type AdminInput, type OperationName } from "../admin/operations.ts";
import type { ParsedArgs } from "../cli.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok, type CommandResult } from "../core/contract.ts";
import { adminResult } from "../serve/api-admin.ts";
import type { FetchLike } from "../serve/probes.ts";

const COMMANDS: Record<string, OperationName> = {
  server: "server",
  "server status": "server",
  config: "config",
  "server start": "control",
  "server stop": "control",
  "server restart": "control",
  "server logs": "logs",
  "server dashboard": "dashboard",
  "team list": "teams",
  "team create": "teamCreate",
  "team restart": "teamRestart",
  "team logs": "teamLogs",
  "token list": "tokens",
  "token create": "tokenCreate",
  "token revoke": "tokenRevoke",
  "member list": "members",
  "member add": "memberAdd",
  "member edit": "memberEdit",
  "member end": "memberEnd",
  "key list": "keys",
  "key unrecorded": "unrecordedTokens",
  "key issue": "keyIssue",
  "key link": "keyLink",
  "key reveal": "keyReveal",
  "key revoke": "keyRevoke",
};

/** Flag name to operation input field. */
const FIELDS: Record<string, string> = {
  store: "store",
  name: "name",
  scope: "scope",
  project: "project",
  handle: "handle",
  "display-name": "displayName",
  contact: "contact",
  memo: "memo",
  member: "memberId",
  "token-id": "tokenId",
  lines: "lines",
};

export interface AdminCommandDeps {
  fetch?: FetchLike;
  stdin?: () => Promise<string>;
}

export async function adminCommand(ctx: Ctx, args: ParsedArgs, deps: AdminCommandDeps = {}): Promise<CommandResult> {
  const words = args.positionals.join(" ");
  const flag = (name: string) => (typeof args.flags[name] === "string" ? (args.flags[name] as string) : "");
  const stdin = deps.stdin ?? (() => Bun.stdin.text());
  const applyHint = { next: "run the same command with --apply" };

  if (words === "" || words === "status") return ok("admin", "status", adminMode(ctx));
  if (words === "connect") {
    if (!ctx.apply) return ok("admin", "plan", { url: flag("url") ? managementAddress(flag("url")) : "" }, applyHint);
    if (args.flags["key-stdin"] !== true) throw new DockError("bad_arguments", "give the management key on stdin with --key-stdin");
    return ok("admin", "applied", await connectAdmin(ctx, { url: flag("url"), key: await stdin() }, deps.fetch), { apply: true });
  }
  if (words === "disconnect") {
    if (!ctx.apply) return ok("admin", "plan", adminMode(ctx), applyHint);
    return ok("admin", "applied", disconnectAdmin(ctx), { apply: true });
  }

  const name = COMMANDS[words];
  if (!name) throw new DockError("bad_arguments", `unknown admin command: ${words}`, `gbrain-dock admin [connect|disconnect|${Object.keys(COMMANDS).join("|")}]`);
  const input: AdminInput = {};
  for (const [option, field] of Object.entries(FIELDS)) if (typeof args.flags[option] === "string") input[field] = args.flags[option];
  if (name === "control") input.action = args.positionals[1];
  if (flag("id")) input[name === "tokenRevoke" ? "id" : "keyId"] = flag("id");
  const backend = await openAdminBackend(ctx, deps.fetch);
  if (name === "keyReveal") {
    if (args.flags["key-stdin"] !== true) throw new DockError("bad_arguments", "give the management key again on stdin with --key-stdin");
    input.adminKey = await stdin();
  }
  if (name === "teamCreate" && ctx.apply && args.flags["writer-password-stdin"] === true) input.writerPassword = (await stdin()).replace(/\r?\n$/, "");
  const prepared = OPERATIONS[name].prepare(backend, input);
  if (OPERATIONS[name].change && !ctx.apply) return ok("admin", "plan", await prepared.plan!(), applyHint);
  return adminResult(name, await prepared.run());
}
