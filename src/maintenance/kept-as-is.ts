// The user's own gbrain used as it is, with nothing switched on: a normal state, broken only when gbrain or its brain cannot be read.

import { withSavedConfig, type Ctx } from "../core/context.ts";
import { findGbrainCli, makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { canReadBrain } from "../core/gbrain-restore.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";
import { hasMcpEntryReceipt } from "../harness/receipts.ts";
import { customBrainHome } from "../onboarding/dock-brain-home.ts";
import { readExistingGbrainState } from "../onboarding/existing-gbrain-choice.ts";

export interface KeptAsIs {
  problem: "noGbrain" | "unreadable" | null;
}

/** The status is read every half minute; one read of the brain serves that long. */
const PROBE_KEEP_MS = 60_000;
const probes = new Map<string, { at: number; isReadable: Promise<boolean> }>();

function canReadLately(ctx: Ctx, gbrain: GbrainRunner): Promise<boolean> {
  const kept = probes.get(ctx.gbrainHome);
  if (kept && Date.now() - kept.at < PROBE_KEEP_MS) return kept.isReadable;
  const isReadable = canReadBrain(ctx, gbrain);
  probes.set(ctx.gbrainHome, { at: Date.now(), isReadable });
  return isReadable;
}

/** null when gbrain-dock runs anything on this gbrain, or the user did not choose "use as is". */
export async function keptAsIs(ctx: Ctx, gbrain?: GbrainRunner): Promise<KeptAsIs | null> {
  const saved = withSavedConfig(ctx);
  const state = readExistingGbrainState(saved);
  if (state?.choice !== "use-as-is" || state.enabledJobs.length || hasMcpEntryReceipt(saved.stateDir)) return null;
  if (isGbrainInstalledByDock(saved) || customBrainHome(saved) === "dock") return null;
  if (!findGbrainCli(saved)) return { problem: "noGbrain" };
  return { problem: (await canReadLately(saved, gbrain ?? makeGbrainRunner(saved))) ? null : "unreadable" };
}
