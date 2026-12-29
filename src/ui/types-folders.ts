// The documents-folder part of the UI types: a registered folder with its state, and adding several at once.

import type { LeftOutPages } from "../core/contract-left-out.ts";

export type DocsFolderState = "idle" | "indexing" | "error" | "missing";

/** One folder on disk: a plain entry's own folder, or one folder a "*" entry expands to. */
export interface DocsSubfolder {
  counts?: import("../core/contract.ts").ImportCounts;
  path: string;
  /** Documents counted at the last import or check; null before the first run reached the folder. */
  docCount: number | null;
  lastIndexedAt: string | null;
  status: DocsFolderState;
  error?: string;
  /** The error says in words that the folder, or a part of it, could not be read. */
  isUnreadable?: boolean;
  /** The error said in words for this screen, when its kind is one the screen cannot tell from the text. */
  reason?: string;
  /** Documents changed since the last import. */
  changed?: boolean;
  /** Pages in the brain from left-out subfolders. */
  leftOutPages?: LeftOutPages;
}

/** A registered docs folder (config.docsFolders entry) with its state summed over its folders. */
export interface DocsFolderEntry {
  /** As registered; may hold one "*" segment. */
  path: string;
  source: string;
  extensions: string[];
  wildcard: boolean;
  /** The <home>\gbrain folder created on the first install. */
  isDefault: boolean;
  /** Sum over the folders; null when no run has counted any of them yet. */
  docCount: number | null;
  /** Latest over the folders. */
  lastIndexedAt: string | null;
  /** indexing when any folder is, else error when any folder failed (or a pattern matches none), else idle. */
  status: DocsFolderState;
  error?: string;
  /** The error says in words that the folder, or a part of it, could not be read. */
  isUnreadable?: boolean;
  /** The error said in words for this screen, when its kind is one the screen cannot tell from the text. */
  reason?: string;
  /** Folders with documents changed since their last import (waiting for the next run). */
  changedCount?: number;
  folders: DocsSubfolder[];
}

export interface AddFoldersRequestItem {
  path: string;
  /** gbrain source name; absent: the default source (config.ingest.source). */
  source?: string;
}

export interface AddFoldersResult {
  added: string[];
  skipped: { path: string; reason: string }[];
  folders: DocsFolderEntry[];
}
