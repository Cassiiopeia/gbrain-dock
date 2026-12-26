// At a start, before the server: a repair that was cut off is undone, and a brain not looked at yet is looked at once.

import type { Ctx } from "../core/context.ts";
import { brainDir } from "../core/brain.ts";
import { isAddressHeld } from "../core/database-address.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { gbrainLockProbe, type LockProbe } from "../onboarding/brain-discovery.ts";
import { countRepair, findOutsideSources, isRepairable } from "../onboarding/brain-repair-find.ts";
import { readRepair, writeRepair } from "../onboarding/brain-repair-record.ts";
import { endUnfinished } from "../onboarding/brain-repair-run.ts";
import { existingGbrainServerHold } from "../onboarding/existing-gbrain-hold.ts";

/** Why the server must not start: a repair changed the brain and has not been finished or undone. */
export const repairHold = (ctx: Ctx): string | null => (readRepair(ctx)?.isChanging ? m("brainRepair.held") : null);

export async function repairAtStart(ctx: Ctx, probe: LockProbe = gbrainLockProbe(ctx)): Promise<string | null> {
  const record = readRepair(ctx);
  if (record?.phase === "running") {
    if (record.isChanging && (await probe(brainDir(ctx))).isInUse !== false) return "a repair of the copied brain was cut off and the brain is still open in another program; nothing was changed";
    const ended = await endUnfinished(ctx, { runner: makeGbrainRunner }, "cut off");
    return `a repair of the copied brain was cut off: ${ended.phase === "failed" ? "the brain is as it was before" : `it could not be put back (${ended.reason})`}`;
  }
  if (record || !isRepairable(ctx) || isAddressHeld(ctx) || existingGbrainServerHold(ctx)) return null;
  const gbrain = makeGbrainRunner(ctx);
  if (!gbrain.locate()) return null;
  const found = await findOutsideSources(ctx, gbrain);
  if (found === "unreachable") return null;
  if (!found) {
    writeRepair(ctx, { phase: "none" });
    return null;
  }
  writeRepair(ctx, { phase: "found", sources: found.sources, counts: await countRepair(ctx, gbrain, found.sources) });
  return `${found.sources.length} source folders of this brain are still in the folder it was copied from`;
}
