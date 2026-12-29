// At a start, before the server: a repair that was cut off is undone, and a brain not looked at yet is looked at once.

import type { Ctx } from "../core/context.ts";
import { isAddressHeld } from "../core/database-address.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { gbrainLockProbe, type LockProbe } from "../onboarding/brain-discovery.ts";
import { findOutsideSources, isRepairable } from "../onboarding/brain-repair-find.ts";
import { readRepair, writeRepair } from "../onboarding/brain-repair-record.ts";
import { endUnfinished, removeMade } from "../onboarding/brain-repair-run.ts";
import { existingGbrainServerHold } from "../onboarding/existing-gbrain-hold.ts";

/** Why the server must not start: a repair changed the brain and has not been finished or undone. */
export const repairHold = (ctx: Ctx): string | null => (readRepair(ctx)?.isChanging ? m("brainRepair.held") : null);

export async function repairAtStart(ctx: Ctx, probe: LockProbe = gbrainLockProbe(ctx)): Promise<string | null> {
  const record = readRepair(ctx);
  if (record?.phase === "running") {
    const ended = await endUnfinished(ctx, { runner: makeGbrainRunner, probe }, "cut off");
    return `a repair of the copied brain was cut off: ${ended.phase === "failed" ? "the brain is as it was before" : `it could not be put back (${ended.reason})`}`;
  }
  // Cut while the temporary folder was being removed
  if (record?.phase === "done" && record.made && record.left === undefined) removeMade(ctx, record);
  // A source was on a drive that was not connected, or the old folder could not be made again: looked at again
  const isLookingAgain = (record?.phase === "done" && record.hasUnreachable === true) || (record?.phase === "found" && record.refused !== undefined);
  if ((record && !isLookingAgain) || !isRepairable(ctx) || isAddressHeld(ctx) || existingGbrainServerHold(ctx)) return null;
  const gbrain = makeGbrainRunner(ctx);
  if (!gbrain.locate()) return null;
  const found = await findOutsideSources(ctx, gbrain, record?.made);
  if (found === "unreachable") return null;
  if (!found) {
    writeRepair(ctx, record ? { ...record, hasUnreachable: false } : { phase: "none" });
    return null;
  }
  // Counted when the card is first shown: that reads every page, too long to hold a start back for
  writeRepair(ctx, { phase: "found", sources: found.sources, hasUnreachable: found.hasUnreachable, goneFrom: found.goneFrom, refused: found.refused });
  return `${found.sources.length} source folders of this brain are still in the folder it was copied from`;
}
