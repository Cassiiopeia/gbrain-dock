// gbrain-dock gbrain-update                      installed gbrain, the channel's latest build, the last result and backups
// gbrain-dock gbrain-update --check              ask GitHub now
// gbrain-dock gbrain-update --apply [--force] [--even-if-busy]  install the channel's build (backup, install, migrate, verify, roll back on failure);
//                                                 --even-if-busy: go on although an AI tool called gbrain in the last minutes
//                                                 --even-if-shared: update a PostgreSQL database that other devices may use
//                                                 --without-database-backup: update a PostgreSQL brain that cannot be dumped
// gbrain-dock gbrain-update --rollback [--apply] plan / restore the newest kept backup
// Installing stops the gbrain server, so apply and rollback run inside `gbrain-dock serve` (its queue); status and the check
// also work without it.

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { checkGbrainUpdate, readUpdateState, withAvailability, type GbrainUpdateState } from "../core/gbrain-update.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";

export interface GbrainUpdateCommandDeps {
  fetch?: FetchLike;
  engine?: EngineClient | null;
}

function nextHint(state: GbrainUpdateState): string | null {
  if (state.inProgress) return "gbrain-dock gbrain-update  (progress)";
  if (state.updateAvailable) return "gbrain-dock gbrain-update --apply";
  return null;
}

export async function gbrainUpdateCommand(ctx: Ctx, args: ParsedArgs, deps: GbrainUpdateCommandDeps = {}): Promise<CommandResult> {
  const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
  const isRollback = args.flags.rollback === true;
  if (isRollback) {
    if (!ctx.apply) {
      const state = engine ? (await engine.call<GbrainUpdateState>("GET", "/gbrain/update")).data ?? null : withAvailability(readUpdateState(ctx), ctx.now());
      if (!state?.rollbackTo) throw new DockError("no_backup", "no gbrain backup to roll back to", "a backup is made by each update");
      return ok("gbrain-update", "plan", { from: state.current, to: state.rollbackTo }, { next: "gbrain-dock gbrain-update --rollback --apply" });
    }
    if (!engine) throw new DockError("not_running", "gbrain-dock serve is not running; the rollback stops and restarts its gbrain server", "gbrain-dock serve  (or double-click gbrain-dock.exe)");
    return engine.call("POST", "/gbrain/update/rollback", {});
  }
  if (ctx.apply) {
    if (!engine) throw new DockError("not_running", "gbrain-dock serve is not running; the update stops and restarts its gbrain server", "gbrain-dock serve  (or double-click gbrain-dock.exe)");
    return engine.call("POST", "/gbrain/update/apply", { ...(args.flags.force === true ? { force: true } : {}), ...(args.flags["even-if-busy"] === true ? { isBusyConfirmed: true } : {}), ...(args.flags["even-if-shared"] === true ? { isSharedDatabaseConfirmed: true } : {}), ...(args.flags["without-database-backup"] === true ? { isDatabaseBackupSkipped: true } : {}) });
  }
  if (args.flags.check === true) {
    if (engine) return engine.call("POST", "/gbrain/update/check", {});
    const state = await checkGbrainUpdate(ctx, { fetch: deps.fetch });
    return ok("gbrain-update", "status", state, { next: nextHint(state) });
  }
  if (engine) return engine.call("GET", "/gbrain/update");
  const state = withAvailability(readUpdateState(ctx), ctx.now());
  return ok("gbrain-update", "status", state, { next: nextHint(state) });
}
