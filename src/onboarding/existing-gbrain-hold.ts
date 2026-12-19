// A gbrain the user already runs: gbrain-dock's own jobs stay out of its brain until the user decides.

import { isLocalStoreReady } from "./set-up-state.ts";
import type { Ctx } from "../core/context.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";

/**
 * Why gbrain-dock's jobs (scheduler, summaries, backfill, update tick, watch, tool-file sync) must not start, or null: gbrain and its brain exist, no trusted install record
 * The gbrain server and Ollama are not held, so tools connected through gbrain-dock keep working
 */
export function existingGbrainHoldReason(ctx: Ctx): string | null {
  if (isGbrainInstalledByDock(ctx)) return null;
  if (!findGbrainCli(ctx) || !isLocalStoreReady(ctx)) return null;
  return "a gbrain that gbrain-dock did not install is already set up on this PC; its jobs stay off until you decide (press Update to let gbrain-dock manage it)";
}
