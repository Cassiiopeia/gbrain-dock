import { copyFileSync, cpSync, lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { brainDir, inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { discardCopy } from "../core/gbrain-restore.ts";
import { readInstallManifest } from "../uninstall/manifest.ts";
import { dockBrainHome } from "./dock-brain-home.ts";
import { isUsersOwnGbrain } from "./existing-gbrain-hold.ts";

export function canChangeEmbedding(ctx: Ctx): boolean {
  const brain = inspectBrain(ctx);
  if (!brain.initialized) return brain.configFile.state === "missing";
  const dir = brainDir(ctx);
  if (brain.engine !== "pglite" || !brain.databasePath || resolve(brain.databasePath) !== resolve(dir, "brain.pglite")) return false;
  if (ctx.config.paths.gbrainHome && resolve(ctx.gbrainHome) !== resolve(dockBrainHome(ctx))) return false;
  if (isUsersOwnGbrain(ctx) || [ctx.gbrainHome, dir, brain.databasePath].some((path) => lstatSync(path).isSymbolicLink())) return false;
  return readInstallManifest(ctx).some((item) => item.kind === "brain-folder" && item.ref === dir);
}

// A sibling on the same volume lets rollback swap directories while the queue still owns the brain.
export function prepareEmbeddingBackup(ctx: Ctx) {
  if (!canChangeEmbedding(ctx) || !inspectBrain(ctx).initialized) throw new DockError("bad_request", m("embedding.error.owner"));
  const dir = brainDir(ctx);
  const db = join(dir, "brain.pglite");
  const config = join(dir, "config.json");
  const root = mkdtempSync(join(dir, ".dock-embedding-"));
  const saved = join(root, "before");
  const partial = join(root, "partial");
  try {
    // Only schema, vectors and settings can change. Replacing content/ would invalidate checkout identities.
    copyFileSync(config, join(root, "config.json"));
    cpSync(db, saved, { recursive: true, verbatimSymlinks: true, filter: (path) =>
      ![".gbrain-persistence.sock", ".gbrain-resolve.sock"].includes(basename(path)) });
  } catch (error) {
    // Only an incomplete snapshot exists. The active brain has not been touched.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    release: () => discardCopy(ctx, root),
    rollback() {
      renameSync(db, partial);
      try {
        renameSync(saved, db);
      } catch (error) {
        // Keep a usable brain in place and retain the snapshot if swapping it back fails.
        renameSync(partial, db);
        throw error;
      }
      renameSync(join(root, "config.json"), config);
      discardCopy(ctx, root);
    },
  };
}
