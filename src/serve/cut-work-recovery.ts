// What a power cut left half done, finished or put back before the server starts: a gbrain update, a brain import, a
// change of the search model, a repair of a copied brain.

import { join, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { repairStrayDatabaseAtStart } from "../backup/stray-database.ts";
import { brainDir } from "../core/brain.ts";
import { gbrainLockProbe, type LockProbe } from "../onboarding/brain-discovery.ts";
import { IMPORT_FOLDER_NAME } from "../onboarding/brain-repoint.ts";
import { putBackCutImport } from "../onboarding/brain-import.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { findCutEmbeddingChanges, undoCutEmbeddingChange } from "../onboarding/embedding-backup.ts";
import { restoreEmbeddingConfig } from "../onboarding/embedding-choice.ts";
import { repairAtStart } from "./brain-repair-start.ts";
import { recoverGbrainUpdate } from "./gbrain-update-recovery.ts";
import type { GbrainServer } from "./server.ts";
import { waitForMoveBack } from "../core/gbrain-update-marker.ts";
import { hasUnfinishedMoveBack } from "../database/move-back-journal.ts";

export { repairHold } from "./brain-repair-start.ts";

function putImportBack(ctx: Ctx): string | null {
  // Dock already on the copy: the switch happened, only the marker was left
  const isSwitched = () => !!ctx.config.paths.gbrainHome && resolve(ctx.config.paths.gbrainHome) === resolve(dockBrainHome(ctx));
  const aside = putBackCutImport(join(ctx.stateDir, IMPORT_FOLDER_NAME), isSwitched, ctx.now());
  return aside && `an import was cut off before Dock used the copy; the copy is kept at ${aside} and the import can run again`;
}

async function undoEmbeddingChanges(ctx: Ctx, probe: LockProbe): Promise<string | null> {
  const cut = findCutEmbeddingChanges(ctx);
  if (!cut.length) return null;
  // A gbrain of the cut change may still run (only Dock was killed): its folder is not renamed under it
  if ((await probe(brainDir(ctx))).isInUse !== false) return "a change of the search model was cut off and the brain is still open in another program; nothing was changed";
  const lines: string[] = [];
  for (const { root, previous, isWaiting } of cut) {
    if (isWaiting) {
      lines.push(`undoing a change of the search model failed and the brain was written to since; choose in the settings which one stays (earlier copy: ${root})`);
      continue;
    }
    const kept = undoCutEmbeddingChange(ctx, root, { afterSwap: () => restoreEmbeddingConfig(ctx, previous), isReplacedKept: true });
    lines.push(`a change of the search model was cut off; the brain and the settings from before it are back${kept ? `, the replaced database is kept at ${kept}` : ""}`);
  }
  return lines.join("; ");
}

export async function recoverCutWork(ctx: Ctx, server: GbrainServer, probe: LockProbe = gbrainLockProbe(ctx)): Promise<void> {
  // First: every later step reads the brain the settings name
  await repairStrayDatabaseAtStart(ctx, (line) => server.log.write("gbrain-dock", line));
  // An unfinished restore or move comes first: the update is undone on the whole brain it leaves, at a later start
  if (hasUnfinishedMoveBack(ctx)) waitForMoveBack(ctx);
  else await recoverGbrainUpdate(ctx, server);
  for (const recover of [() => putImportBack(ctx), () => undoEmbeddingChanges(ctx, probe), () => repairAtStart(ctx, probe)]) {
    try {
      const done = await recover();
      if (done) server.log.write("gbrain-dock", done);
    } catch (e) {
      // The record stays for the next start; the server still starts and reports what it finds
      server.log.write("gbrain-dock", `recovery after a cut failed: ${errorMessage(e)}`);
    }
  }
}
