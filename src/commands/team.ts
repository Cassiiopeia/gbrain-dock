// gbrain-dock team                                          list the team brains
// gbrain-dock team connect --name <n> --url <u> --key-stdin [--apply]   the access key is read from stdin, never from an argument
// gbrain-dock team enable|disable|remove --id <id> [--apply]
// gbrain-dock team tools --id <id> --on|--off [--apply]     offer a brain to the connected AI tools, or withdraw it
// gbrain-dock team search --q <words> [--brains local;dev]
// gbrain-dock team invite create|accept                     see team-invite.ts

import { connectBrain, listBrains, removeBrain, searchBrains, setBrainEnabled, setBrainTools } from "../brains/brains.ts";
import { planTeamTools, syncTeamTools } from "../brains/tools.ts";
import type { ParsedArgs } from "../cli.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok, type CommandResult } from "../core/contract.ts";
import type { FetchLike } from "../serve/probes.ts";
import { teamInviteCommand } from "./team-invite.ts";

export async function teamCommand(ctx: Ctx, args: ParsedArgs, deps: { fetch?: FetchLike } = {}): Promise<CommandResult> {
  const action = args.positionals[0] ?? "list";
  const flag = (name: string) => (typeof args.flags[name] === "string" ? (args.flags[name] as string) : "");
  const next = (extra: string) => ({ next: `gbrain-dock team ${action} ${extra} --apply` });
  if (action === "list") return ok("team", "status", { brains: listBrains(ctx) });
  if (action === "invite") return teamInviteCommand(ctx, args, deps);
  if (action === "search") {
    const ids = flag("brains").split(/[;,]/).filter(Boolean);
    return ok("team", "status", await searchBrains(ctx, flag("q"), ids.length ? ids : undefined));
  }
  if (action === "connect") {
    if (!ctx.apply) return ok("team", "plan", { name: flag("name"), url: flag("url") }, next(`--name "${flag("name")}" --url ${flag("url")} --key-stdin`));
    if (args.flags["key-stdin"] !== true) throw new DockError("bad_arguments", "give the access key on stdin with --key-stdin");
    return ok("team", "applied", await connectBrain(ctx, { name: flag("name"), url: flag("url"), key: await Bun.stdin.text() }), { apply: true });
  }
  const id = flag("id");
  if (action === "tools" && id) {
    const on = args.flags.on === true;
    if (on === (args.flags.off === true)) throw new DockError("bad_arguments", "team tools takes --on or --off");
    if (!ctx.apply) return ok("team", "plan", { changes: await planTeamTools(ctx, { id, tools: on }) }, next(`--id ${id} --${on ? "on" : "off"}`));
    setBrainTools(ctx, id, on);
    return ok("team", "applied", { changes: await syncTeamTools(ctx, { isOffering: on }) }, { apply: true });
  }
  if (!["enable", "disable", "remove"].includes(action) || !id) throw new DockError("bad_arguments", "team list|connect|enable|disable|remove|search (enable, disable and remove take --id)");
  if (!ctx.apply) return ok("team", "plan", { action, id }, next(`--id ${id}`));
  if (action === "remove") {
    removeBrain(ctx, id);
    await syncTeamTools(ctx);
    return ok("team", "applied", { removed: id }, { apply: true });
  }
  const brain = setBrainEnabled(ctx, id, action === "enable");
  await syncTeamTools(ctx);
  return ok("team", "applied", brain, { apply: true });
}
