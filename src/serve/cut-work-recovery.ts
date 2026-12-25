// What a power cut left half done, finished or put back before the server starts: a gbrain update, a brain import, a
// change of the search model.

import { join, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { IMPORT_FOLDER_NAME } from "../onboarding/brain-repoint.ts";
import { putBackCutImport } from "../onboarding/brain-import.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { findCutEmbeddingChanges, undoCutEmbeddingChange } from "../onboarding/embedding-backup.ts";
import { restoreEmbeddingConfig } from "../onboarding/embedding-choice.ts";
import { recoverGbrainUpdate } from "./gbrain-update-recovery.ts";
import type { GbrainServer } from "./server.ts";

function putImportBack(ctx: Ctx): string | null {
  // Dock already on the copy: the switch happened, only the marker was left
  const isSwitched = () => !!ctx.config.paths.gbrainHome && resolve(ctx.config.paths.gbrainHome) === resolve(dockBrainHome(ctx));
  const aside = putBackCutImport(join(ctx.stateDir, IMPORT_FOLDER_NAME), isSwitched, ctx.now());
  return aside && `an import was cut off before Dock used the copy; the copy is kept at ${aside} and the import can run again`;
}

function undoEmbeddingChanges(ctx: Ctx): string | null {
  const cut = findCutEmbeddingChanges(ctx);
  for (const { root, previous } of cut) {
    undoCutEmbeddingChange(ctx, root, () => restoreEmbeddingConfig(ctx, previous));
  }
  return cut.length ? "a change of the search model was cut off; the brain and the settings from before it are back" : null;
}

export async function recoverCutWork(ctx: Ctx, server: GbrainServer): Promise<void> {
  await recoverGbrainUpdate(ctx, server);
  for (const recover of [putImportBack, undoEmbeddingChanges]) {
    try {
      const done = recover(ctx);
      if (done) server.log.write("gbrain-dock", done);
    } catch (e) {
      // The record stays for the next start; the server still starts and reports what it finds
      server.log.write("gbrain-dock", `recovery after a cut failed: ${errorMessage(e)}`);
    }
  }
}
