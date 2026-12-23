// A gbrain the user already runs: gbrain-dock's own jobs and its own gbrain server stay out of that brain until the user decides, and then only run where switched on.

import { customBrainHome } from "./dock-brain-home.ts";
import { isLocalStoreReady } from "./set-up-state.ts";
import { withSavedConfig } from "../core/context.ts";
import { hasMcpEntryReceipt } from "../harness/receipts.ts";
import { readExistingGbrainState, type ExistingGbrainChoice, type ExistingGbrainJob } from "./existing-gbrain-choice.ts";
import type { Ctx } from "../core/context.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";

const HOLD_REASON = "a gbrain that gbrain-dock did not install is already set up on this PC; its jobs stay off until you switch them on";
const SERVER_HOLD_REASON = "a gbrain that gbrain-dock did not install is already set up on this PC; gbrain-dock's own server stays off until you switch on the AI tool connection";

/**
 * The user's own gbrain: CLI and brain exist, no trusted install record, and the brain is not a folder gbrain-dock made
 * A brain in gbrain-dock's own brain-home (copy or separate) is never the user's own; another paths.gbrainHome is
 */
export function isUsersOwnGbrain(ctx: Ctx): boolean {
  if (isGbrainInstalledByDock(ctx) || customBrainHome(ctx) === "dock") return false;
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
 * Why gbrain-dock must not start its own gbrain server now, or null
 * Held: the user's own gbrain, the toolServer switch is off and no AI tool was connected to gbrain-dock's server
 */
export function existingGbrainServerHold(ctx: Ctx): string | null {
  const policy = existingGbrainJobPolicy(withSavedConfig(ctx));
  if (!policy.isHeld || policy.enabledJobs.has("toolServer") || hasMcpEntryReceipt(ctx.stateDir)) return null;
  return SERVER_HOLD_REASON;
}

/**
 * Why gbrain-dock's jobs (scheduler, summaries, backfill, update tick, watch, tool-file sync) are held, or null
 * Ollama is not held; the gbrain server is held only while no AI tool is connected to it (existingGbrainServerHold)
 */
export function existingGbrainHoldReason(ctx: Ctx): string | null {
  return existingGbrainJobPolicy(ctx).reason;
}
