// The user's own gbrain used as it is, with nothing switched on: a normal state, broken only when gbrain or its brain cannot be read.

import { inspectBrain } from "../core/brain.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { findGbrainCli, makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";
import { hasMcpEntryReceipt } from "../harness/receipts.ts";
import { isBrainBusy } from "../serve/brain-holder.ts";
import { customBrainHome } from "../onboarding/dock-brain-home.ts";
import { readExistingGbrainState } from "../onboarding/existing-gbrain-choice.ts";

export interface KeptAsIs {
  problem: "noGbrain" | "unreadable" | null;
}

type BrainRead = "ok" | "busy" | "broken";

/** The status is read every half minute; one good read of the brain serves that long. Anything else is read again. */
const PROBE_KEEP_MS = 60_000;
/** The status answers within this time, however long gbrain takes. */
const PROBE_ANSWER_MS = 2500;
const probes = new Map<string, { at: number; answer: Promise<BrainRead> }>();
/** Brains whose last finished read failed. */
const broken = new Set<string>();

/** A brain another gbrain command holds is in use, not broken. */
async function readBrain(ctx: Ctx, gbrain: GbrainRunner): Promise<BrainRead> {
  if (!inspectBrain(ctx).initialized || !gbrain.locate()) return "broken";
  // Nothing to ask while a command holds it: the status does not wait
  if (isBrainBusy(ctx)) return "busy";
  try {
    const run = await gbrain.run(["list", "--limit", "1"], { timeoutMs: 300_000 });
    if (run.exitCode === 0) return "ok";
    return isBrainBusy(ctx) || /pglite_busy/.test(run.stderr) ? "busy" : "broken";
  } catch {
    // A runner that cannot start gbrain cannot read the brain.
    return "broken";
  }
}

function readLately(ctx: Ctx, gbrain: GbrainRunner): Promise<BrainRead> {
  const home = ctx.gbrainHome;
  // A brain that is not on disk is seen at once: that look costs no gbrain run
  if (!inspectBrain(ctx).initialized) probes.delete(home);
  let kept = probes.get(home);
  if (!kept || Date.now() - kept.at >= PROBE_KEEP_MS) {
    const answer = readBrain(ctx, gbrain).then((read) => {
      if (read !== "ok") probes.delete(home);
      if (read === "broken") broken.add(home);
      else broken.delete(home);
      return read;
    });
    kept = { at: Date.now(), answer };
    probes.set(home, kept);
  }
  // A slow read is not cut off (it may hold the brain); the screen gets what was last seen
  return Promise.race([kept.answer, Bun.sleep(PROBE_ANSWER_MS).then((): BrainRead => (broken.has(home) ? "broken" : "ok"))]);
}

/** null when gbrain-dock runs anything on this gbrain, or the user did not choose "use as is". */
export async function keptAsIs(ctx: Ctx, gbrain?: GbrainRunner): Promise<KeptAsIs | null> {
  const saved = withSavedConfig(ctx);
  const state = readExistingGbrainState(saved);
  if (state?.choice !== "use-as-is" || state.enabledJobs.length || hasMcpEntryReceipt(saved.stateDir)) return null;
  if (isGbrainInstalledByDock(saved) || customBrainHome(saved) === "dock") return null;
  if (!findGbrainCli(saved)) return { problem: "noGbrain" };
  return { problem: (await readLately(saved, gbrain ?? makeGbrainRunner(saved))) === "broken" ? "unreadable" : null };
}
