// gbrain-dock update [--rollback] [--source <url>] [--apply]
// Without --apply: compare the running version with latest.json and print the plan.
// With --apply: download, verify sha256 and swap <installDir>\gbrain-dock.exe (previous kept as gbrain-dock.old.exe).

import { ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { applyUpdate, planUpdate, type UpdateOptions } from "../core/update.ts";

interface Args {
  flags: Record<string, string | boolean>;
}

export async function updateCommand(ctx: Ctx, args: Args, extra: UpdateOptions = {}): Promise<CommandResult> {
  const rollback = args.flags.rollback === true;
  const opts = { ...extra, rollback, source: typeof args.flags.source === "string" ? args.flags.source : extra.source };

  if (!ctx.apply) {
    const plan = await planUpdate(ctx, opts);
    const next =
      plan.action === "update"
        ? "gbrain-dock update --apply"
        : plan.action === "rollback"
          ? "gbrain-dock update --rollback --apply"
          : plan.action === "downgrade_refused"
            ? "the feed is older than this build; use gbrain-dock update --rollback --apply to go back one version"
            : null;
    const code = plan.action === "update" || plan.action === "rollback" ? "plan" : plan.action;
    return ok("update", code, plan, { next });
  }

  const update = await applyUpdate(ctx, opts);
  if (!update.applied) return ok("update", "up_to_date", update);
  const restart = update.runningInstalled || update.queue.state !== "none" ? "restart gbrain-dock serve (or the tray) to run the new version" : null;
  return ok("update", rollback ? "rolled_back" : "applied", update, { apply: true, next: restart });
}
