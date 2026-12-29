// What Dock knows about a copied brain that still writes its page files into the folder it was copied from: what was
// found, how far the repair got and where the kept files are. Folder and source names, counts and the few page names the screen
// shows; no page text.

import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { IMPORT_FOLDER_NAME } from "./brain-repoint.ts";

/** Why a folder that is gone may not be made again for a moment. */
export type RepairRefusal = "drive" | "cloud" | "link" | "readonly" | "unproven" | "version" | "notConnected" | "occupied";

/** The temporary folder at the old place: what it holds, written down before it is made. */
export interface RebuiltFolder {
  container: string;
  /** Folders above it that were not there. */
  parents: string[];
  /** `text`: written by Dock itself, not copied. */
  files: { path: string; sha: string; text?: string }[];
  /** Volume and file id of `container` once made. */
  identity?: string;
}

export type RepairStep = "rebuild" | "backup" | "read" | "copy" | "switch" | "compare" | "check";

export interface RepairSource {
  id: string;
  /** Where the source's page files are written now, and the same place inside the brain in use. */
  from: string;
  to: string;
}

export interface RepairCounts {
  /** Files in the old folders: all of them are copied. */
  files: number;
  /** Page files that do not say what the database says: the database wins, the file is kept. */
  differ: number;
  /** Files only the old folder has: they stay there, a copy is kept. */
  onlyOld: number;
  /** Page files only the copy has for pages it no longer has (deleted or renamed since the import): kept, not left there. */
  stale: number;
  /** Links and special files in the old folders: never followed or copied, they stay there. */
  links: number;
}

/** What the count after the first press found; kept by the running app only. */
export interface RepairCheck {
  isCounting: boolean;
  counts?: RepairCounts;
  pages?: number;
  /** Pages with a file that says something else than the database. */
  names?: string[];
  /** The folder copied from is on an external or network drive. */
  isOldAway?: boolean;
  reason?: string;
}

export interface RepairRecord {
  /** none: looked at, nothing to repair. */
  phase: "none" | "found" | "running" | "failed" | "putBackFailed" | "done";
  sources?: RepairSource[];
  counts?: RepairCounts;
  /** The first few pages with such a file, and how many there are; the whole list is in the kept folder. */
  differNames?: string[];
  differTotal?: number;
  /** Pages the brain had otherwise than its backup when it was put back: written into the kept folder. */
  saved?: number;
  /** The brain could not be read before it was put back: whether it had such pages is not known. */
  isSavedUnknown?: boolean;
  step?: RepairStep;
  /** How far the present step is, for the steps that count what they do. */
  progress?: { done: number; total: number };
  /** Set from the copy on: until the repair ends, a cut or a failure puts the brain back from the backup. */
  isChanging?: boolean;
  backup?: string;
  kept?: string;
  reason?: string;
  isDismissed?: boolean;
  /** Set when the folder copied from is gone: the brain folder it was. */
  goneFrom?: string;
  refused?: RepairRefusal;
  made?: RebuiltFolder;
  /** Files still in the temporary folder after the repair. */
  left?: number;
  /** A source on a drive that is not connected: looked at again at a later start. */
  hasUnreachable?: boolean;
}

/** Page names a card shows. */
export const NAMES_SHOWN = 5;
/** In the kept folder. */
export const DIFFER_LIST_FILE = "pages-that-differ.txt";
export const SAVED_FOLDER = "differs-from-backup";
/** In the kept folder: the brain as it was when it was put back. */
export const UNFINISHED_FOLDER = "unfinished-repair";

export const REPAIR_FILE_NAME = "brain-repair.json";
// Beside the record of the import, and dropped with it
const recordPath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, IMPORT_FOLDER_NAME, REPAIR_FILE_NAME);

export function readRepair(ctx: Pick<Ctx, "stateDir">): RepairRecord | null {
  const read = readJsonObject(recordPath(ctx));
  return read.state === "ok" && typeof read.value.phase === "string" ? (read.value as unknown as RepairRecord) : null;
}

export const writeRepair = (ctx: Pick<Ctx, "stateDir">, record: RepairRecord): void => writeJsonAtomic(recordPath(ctx), record);
export const forgetRepair = (ctx: Pick<Ctx, "stateDir">): void => rmSync(recordPath(ctx), { force: true });
