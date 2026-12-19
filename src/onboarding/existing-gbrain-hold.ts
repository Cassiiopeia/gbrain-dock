// A gbrain the user already runs: gbrain-dock's own jobs stay out of its brain until the user decides, and then only run where switched on.

import { isLocalStoreReady } from "./set-up-state.ts";
import { readExistingGbrainState, type ExistingGbrainChoice, type ExistingGbrainJob } from "./existing-gbrain-choice.ts";
import type { Ctx } from "../core/context.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";

const HOLD_REASON = "a gbrain that gbrain-dock did not install is already set up on this PC; its jobs stay off until you switch them on";

/**
 * The user's own gbrain: CLI and brain exist, no trusted install record, and the brain is not a folder gbrain-dock made
 * paths.gbrainHome is a brain gbrain-dock created (copy or separate): never the user's own
 */
export function isUsersOwnGbrain(ctx: Ctx): boolean {
  if (isGbrainInstalledByDock(ctx) || ctx.config.paths.gbrainHome) return false;
  return !!findGbrainCli(ctx) && isLocalStoreReady(ctx);
}

export interface ExistingGbrainJobPolicy {
  /** false: gbrain-dock manages this gbrain and every job runs. */
  isHeld: boolean;
  reason: string | null;
  choice: ExistingGbrainChoice | null;
  /** Jobs allowed while held (use-as-is, switched on by hand). */
  enabledJobs: ReadonlySet<ExistingGbrainJob>;
  /** use-as-is: the gbrain stays the user's; no automatic update and no Update button. */
  isUpdateBlocked: boolean;
}

const NOT_HELD: ExistingGbrainJobPolicy = { isHeld: false, reason: null, choice: null, enabledJobs: new Set(), isUpdateBlocked: false };

/** Which jobs may run: all (gbrain-dock's own gbrain or a brain it made), or the switched-on ones (the user's own gbrain). */
export function existingGbrainJobPolicy(ctx: Ctx): ExistingGbrainJobPolicy {
  if (!isUsersOwnGbrain(ctx)) return NOT_HELD;
  const state = readExistingGbrainState(ctx);
  const isUseAsIs = state?.choice === "use-as-is";
  return {
    isHeld: true,
    reason: HOLD_REASON,
    choice: state?.choice ?? null,
    enabledJobs: new Set(isUseAsIs ? state.enabledJobs : []),
    isUpdateBlocked: isUseAsIs,
  };
}

/**
 * Why gbrain-dock's jobs (scheduler, summaries, backfill, update tick, watch, tool-file sync) are held, or null
 * The gbrain server and Ollama are not held, so tools connected through gbrain-dock keep working
 */
export function existingGbrainHoldReason(ctx: Ctx): string | null {
  return existingGbrainJobPolicy(ctx).reason;
}
