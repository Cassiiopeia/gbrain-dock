// gbrain-dock storage [cleanup] [--apply]: where gbrain-dock keeps things on this PC with their sizes; cleanup removes old backups.

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { cleanupBackups, storageLocations } from "../core/storage.ts";
import type { ParsedArgs } from "../cli.ts";

export async function storageCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  const action = args.positionals[0] ?? "";
  if (!action) return ok("storage", "status", storageLocations(ctx));
  if (action !== "cleanup") throw new DockError("bad_arguments", `unknown storage action: ${action}`, "gbrain-dock storage | gbrain-dock storage cleanup [--apply]");
  if (!ctx.apply) return ok("storage cleanup", "plan", { removes: "gbrain backups beyond the newest 2, AI tool file backups older than 30 days that no connection needs, download leftovers" }, { next: "gbrain-dock storage cleanup --apply" });
  return ok("storage cleanup", "applied", cleanupBackups(ctx), { apply: true });
}
