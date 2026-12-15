// Copy of a brain with progress: files are copied in chunks (the engine stays free), into a staging folder next to the target.
// Only a verified copy is moved to the target, so a stopped or failed copy leaves nothing behind but the untouched original.

import { chmodSync, createReadStream, createWriteStream, lstatSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { detectIndent, readJsonObject, readText, stamp, writeJsonAtomic } from "../core/fsutil.ts";
import { isBrainBackupPath } from "../core/gbrain-backup.ts";
import { measureFolder } from "./brain-discovery.ts";
import { LEDGER_FILE_NAME, listFiles, type BrainImportLedger, type BrainImportPlan } from "./brain-import.ts";

/** Phases the screen shows: copy (bytes), check (files and sizes against the source). */
export type CopyPhase = "copy" | "check";
export interface CopyProgress {
  phase: CopyPhase;
  copiedBytes: number;
  totalBytes: number;
}

export const stagingFolderOf = (target: string): string => `${target}.copying`;

const sizeOf = (path: string): number => lstatSync(path).size;

/** Copies one file in chunks, reporting every chunk; aborts at once when the signal fires. */
async function copyFileWithProgress(from: string, to: string, signal: AbortSignal, onBytes: (bytes: number) => void): Promise<void> {
  mkdirSync(dirname(to), { recursive: true });
  const counter = new Transform({ transform(chunk, _encoding, done) { onBytes(chunk.length); done(null, chunk); } });
  await pipeline(createReadStream(from), counter, createWriteStream(to), { signal });
  chmodSync(to, lstatSync(from).mode);
}

/** Copy > check > move into place > point config.json at the new place > undo ledger. Any failure or stop removes everything made so far. */
export async function applyBrainImportWithProgress(ctx: Ctx, plan: BrainImportPlan, ledgerFolder: string, options: { signal: AbortSignal; onProgress: (progress: CopyProgress) => void }): Promise<BrainImportLedger> {
  const staging = stagingFolderOf(plan.target);
  // A leftover of a crashed run is not a copy of anything
  rmSync(staging, { recursive: true, force: true });
  const files = listFiles(plan.source, (path) => !isBrainBackupPath(plan.source, path));
  const totalBytes = files.reduce((sum, path) => sum + sizeOf(path), 0);
  let copiedBytes = 0;
  const report = (phase: CopyPhase) => options.onProgress({ phase, copiedBytes, totalBytes });
  let isMoved = false;
  try {
    report("copy");
    for (const file of files) {
      await copyFileWithProgress(file, join(staging, relative(plan.source, file)), options.signal, (bytes) => {
        copiedBytes += bytes;
        report("copy");
      });
    }
    // Check (same files, same sizes as the source)
    report("check");
    const copied = listFiles(staging, () => false);
    if (copied.length !== files.length || files.some((file) => sizeOf(join(staging, relative(plan.source, file))) !== sizeOf(file))) {
      throw new DockError("copy_mismatch", "the copy does not match the brain it was taken from; it was removed and the original is untouched");
    }
    mkdirSync(dirname(plan.target), { recursive: true });
    renameSync(staging, plan.target);
    isMoved = true;
    const configPath = join(plan.target, "config.json");
    const config = readJsonObject(configPath);
    if (config.state === "ok" && typeof config.value.database_path === "string") {
      writeJsonAtomic(configPath, { ...config.value, database_path: join(plan.target, "brain.pglite") }, { indent: detectIndent(readText(configPath)) });
    }
    const ledger: BrainImportLedger = { source: plan.source, target: plan.target, copiedAt: stamp(ctx.now()), fileCount: copied.length, sizeBytes: measureFolder(plan.target).sizeBytes };
    writeJsonAtomic(join(ledgerFolder, LEDGER_FILE_NAME), ledger);
    return ledger;
  } catch (error) {
    // Nothing half-done stays (staging, or a moved target without its ledger)
    rmSync(staging, { recursive: true, force: true });
    if (isMoved) rmSync(plan.target, { recursive: true, force: true });
    if (options.signal.aborted) throw new DockError("copy_stopped", "the copy was stopped; nothing was kept and the original is untouched");
    throw error;
  }
}
