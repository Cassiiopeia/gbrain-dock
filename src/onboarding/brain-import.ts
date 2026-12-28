// Bring an existing brain over by COPY: plan (checks) > copy > verify against the source > undo ledger.
// The source is never written or locked; it is only read, and a source in use blocks the run.

import { refuseDatabaseServer, refuseIncompleteDatabase } from "../core/brain-database.ts";
import { copyEnv } from "../core/database-address.ts";
import { m } from "../core/i18n.ts";
import { cpSync, existsSync, readdirSync, renameSync, rmSync, statfsSync, lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { isBrainBackupPath } from "../core/gbrain-backup.ts";
import { detectIndent, readJsonObject, readText, stamp, writeJsonAtomic } from "../core/fsutil.ts";
import { measureFolder, type LockProbe } from "./brain-discovery.ts";
import { REPAIR_FILE_NAME } from "./brain-repair-record.ts";

/** Copy needs the brain's size plus this share of it as room to spare (20%). */
const FREE_SPACE_MARGIN_RATIO = 0.2;
export const LEDGER_FILE_NAME = "brain-import.json";
/** Present from just before the copy takes its place until Dock uses it: an import cut in between is put back */
const PENDING_FILE_NAME = "brain-import-pending.json";

export interface BrainImportPlan {
  source: string;
  target: string;
  sourceSizeBytes: number;
  freeBytes: number | null;
}

export interface BrainImportLedger {
  source: string;
  target: string;
  copiedAt: string;
  /** Files and bytes of the copy as it was made. */
  fileCount: number;
  sizeBytes: number;
}

/** What is every file path under a folder (sockets and lock files excluded, as the copy does). */
export function listFiles(folder: string, skip: (path: string) => boolean): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (skip(path)) continue;
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) found.push(path);
    }
  };
  walk(folder);
  return found;
}

/** Checks before any copy: source is a brain, target is free, enough disk, source not in use (blocks, with the holder named). */
export async function planBrainImport(ctx: Ctx, source: string, target: string, probe: LockProbe): Promise<BrainImportPlan> {
  const from = resolve(source);
  const to = resolve(target);
  if (existsSync(join(from, "config.json"))) refuseDatabaseServer(from, copyEnv(ctx.gbrainHome, ctx.stateDir, ctx.env));
  if (!existsSync(join(from, "config.json")) || !existsSync(join(from, "brain.pglite"))) throw new DockError("bad_arguments", `${from} is not a gbrain brain folder (config.json and brain.pglite are missing)`);
  // Read only: an incomplete database would be copied as it is and Dock would start on an empty brain
  refuseIncompleteDatabase(from, [to]);
  if (from.toLowerCase() === to.toLowerCase() || to.toLowerCase().startsWith(`${from.toLowerCase()}/`) || to.toLowerCase().startsWith(`${from.toLowerCase()}\\`)) throw new DockError("bad_arguments", "the copy cannot go into the brain it is taken from");
  if (existsSync(to)) throw new DockError("target_exists", m("brain-import.error.targetExists", { folder: to }));
  const lock = await probe(from);
  // "Unknown" counts as in use: nothing is copied while it cannot be told that the brain is closed
  if (lock.isInUse !== false) throw new DockError("source_in_use", lock.isInUse ? m("brain-import.error.inUseBy", { pid: lock.holder?.pid ?? "unknown", program: lock.holder?.subcommand ?? "unknown" }) : m("brain-import.error.inUseUnknown"));
  const sourceSizeBytes = measureFolder(from).sizeBytes;
  let freeBytes: number | null = null;
  try {
    const stat = statfsSync(existsSync(dirname(to)) ? dirname(to) : ctx.home);
    freeBytes = Number(stat.bavail) * Number(stat.bsize);
  } catch {
    // free space cannot be read here: the check is skipped, not failed
  }
  const neededBytes = sourceSizeBytes * (1 + FREE_SPACE_MARGIN_RATIO);
  if (freeBytes !== null && freeBytes < neededBytes) throw new DockError("not_enough_space", m("brain-import.error.noSpace", { needed: Math.ceil(neededBytes / 1e6), free: Math.floor(freeBytes / 1e6) }));
  return { source: from, target: to, sourceSizeBytes, freeBytes };
}

/** Copy > point config.json at the new place > verify file count and sizes against the source > write the undo ledger. A failed verify removes the half copy. */
export function applyBrainImport(ctx: Ctx, plan: BrainImportPlan, ledgerFolder: string): BrainImportLedger {
  const skip = (path: string) => !isBrainBackupPath(plan.source, path);
  const before = listFiles(plan.source, skip);
  cpSync(plan.source, plan.target, { recursive: true, filter: (path) => isBrainBackupPath(plan.source, path) });
  const configPath = join(plan.target, "config.json");
  const config = readJsonObject(configPath);
  if (config.state === "ok" && typeof config.value.database_path === "string") {
    writeJsonAtomic(configPath, { ...config.value, database_path: join(plan.target, "brain.pglite") }, { indent: detectIndent(readText(configPath)) });
  }
  // Verify: same files, same sizes (config.json is the one file allowed to differ)
  const copied = listFiles(plan.target, () => false);
  const sizeOf = (path: string) => lstatSync(path).size;
  const isSame = copied.length === before.length && before.every((path) => path.endsWith("config.json") || sizeOf(join(plan.target, path.slice(plan.source.length + 1))) === sizeOf(path));
  if (!isSame) {
    rmSync(plan.target, { recursive: true, force: true });
    throw new DockError("copy_mismatch", m("brain-import.error.mismatch"));
  }
  const ledger: BrainImportLedger = { source: plan.source, target: plan.target, copiedAt: stamp(ctx.now()), fileCount: copied.length, sizeBytes: measureFolder(plan.target).sizeBytes };
  writeJsonAtomic(join(ledgerFolder, LEDGER_FILE_NAME), ledger);
  return ledger;
}

export const markImportPending = (ledgerFolder: string, target: string): void => writeJsonAtomic(join(ledgerFolder, PENDING_FILE_NAME), { target });
export const clearImportPending = (ledgerFolder: string): void => rmSync(join(ledgerFolder, PENDING_FILE_NAME), { force: true });

/** At a start: a copy that Dock never switched to is set aside (never deleted), so the import can run again. Returns where it went. */
export function putBackCutImport(ledgerFolder: string, isSwitched: (target: string) => boolean, now: Date): string | null {
  const pending = readJsonObject(join(ledgerFolder, PENDING_FILE_NAME));
  if (pending.state !== "ok" || typeof pending.value.target !== "string") return null;
  const target = pending.value.target;
  let aside: string | null = null;
  if (!isSwitched(target)) {
    aside = setImportedCopyAside({ target } as BrainImportLedger, now);
    forgetImport(ledgerFolder);
  }
  clearImportPending(ledgerFolder);
  return aside;
}

/** The record of the copy to undo. Throws before anything changes when there is none, or the original brain is gone. */
export function readImportToUndo(ledgerFolder: string): BrainImportLedger {
  const read = readJsonObject(join(ledgerFolder, LEDGER_FILE_NAME));
  if (read.state !== "ok") throw new DockError("nothing_to_undo", m("refused.noImport"));
  const ledger = read.value as unknown as BrainImportLedger;
  if (!existsSync(ledger.source)) throw new DockError("source_missing", m("refused.importSourceGone", { source: ledger.source }));
  return ledger;
}

/** What the screen needs to offer the undo; null when no copy is recorded. */
export function recordedImport(ledgerFolder: string): BrainImportLedger | null {
  const read = readJsonObject(join(ledgerFolder, LEDGER_FILE_NAME));
  return read.state === "ok" ? (read.value as unknown as BrainImportLedger) : null;
}

/** The copy is never deleted: memories may have been saved in it since. Returns where it went; null when it was gone. */
export function setImportedCopyAside(ledger: BrainImportLedger, now: Date): string | null {
  if (!existsSync(ledger.target)) return null;
  let aside = `${ledger.target}.gbrain-dock-undone-${stamp(now)}`;
  for (let i = 2; existsSync(aside); i++) aside = `${ledger.target}.gbrain-dock-undone-${stamp(now)}-${i}`;
  renameSync(ledger.target, aside);
  return aside;
}

/** Last step of an undo: until then a cut undo can be run again. What was found about the copy goes with it. */
export const forgetImport = (ledgerFolder: string): void => {
  for (const name of [LEDGER_FILE_NAME, REPAIR_FILE_NAME]) rmSync(join(ledgerFolder, name), { force: true });
};

/** Sets the copy aside and drops the record; the source stays as it was. */
export function undoBrainImport(ledgerFolder: string, now: Date = new Date()): string | null {
  const aside = setImportedCopyAside(readImportToUndo(ledgerFolder), now);
  forgetImport(ledgerFolder);
  return aside;
}

export type SearchByMeaning = { isAvailable: true } | { isAvailable: false; reason: "embeddings-off" | "other-dimensions" };

/** Whether search by meaning works on the copy as it is (the copy keeps the source's own settings, nothing is re-embedded); otherwise keyword search stays. */
export function describeSearchByMeaning(brain: { embeddingModel: string | null; embeddingDimensions: number | null }, dockEmbeddingDimensions: number): SearchByMeaning {
  if (!brain.embeddingModel || !brain.embeddingDimensions) return { isAvailable: false, reason: "embeddings-off" };
  if (brain.embeddingDimensions !== dockEmbeddingDimensions) return { isAvailable: false, reason: "other-dimensions" };
  return { isAvailable: true };
}
