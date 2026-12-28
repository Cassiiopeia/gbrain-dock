// Reading a documents folder: its fingerprint, and what could not be read with the reason in words.

import { readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { pathKey } from "../core/docs-folders.ts";
import { sha256 } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";

/** What a scan could not read. */
export interface UnreadablePart {
  /** Error code of the first failure (EACCES, EBUSY ...). */
  code: string;
  /** Path of the first failure below the scanned folder; "" when the folder itself could not be read. */
  path: string;
  /** Folders and files that could not be read. */
  count: number;
}

/** True for an error that means "not there", which is a different case from "there but not readable". */
export function isGone(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes(errorCode(error));
}

export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | null)?.code ?? "unknown";
}

function reasonText(code: string): string {
  if (code === "EACCES" || code === "EPERM") return m("folder-read.permission");
  if (code === "EBUSY") return m("folder-read.busy");
  return m("folder-read.other", { code });
}

/** Code of a folder that had documents and now holds nothing: an unplugged disk can leave its empty mount point behind. */
export const EMPTIED_CODE = "EMPTIED";

export function unreadableText({ code, path, count }: UnreadablePart): string {
  if (code === EMPTIED_CODE) return m("folder-read.emptied");
  const reason = reasonText(code);
  return path ? m("folder-read.some", { count, path, reason }) : m("folder-read.all", { reason });
}

/** Skipped while fingerprinting: dot folders (.git, .obsidian ...) and node_modules. */
function isSkippedDir(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

export interface FolderScan {
  fingerprint: string;
  /** Files with one of the extensions. */
  docCount: number;
  /** Nothing in the folder at all but dot entries. */
  isEmpty?: boolean;
  /** Set when the folder or something in it could not be read: docCount is then not the whole folder. */
  unreadable?: UnreadablePart;
}

/**
 * Folder > sha256 of the sorted "relativePath|size|mtimeMs" and document count; null when missing, unreadable parts named.
 * Without extensions every file counts; excluded subfolders are left out.
 */
export function scanFolder(folder: string, opts: { extensions?: string[]; exclude?: string[] } = {}): FolderScan | null {
  let unreadable: UnreadablePart | undefined;
  const noteUnreadable = (path: string, error: unknown) => {
    if (unreadable) unreadable.count++;
    else unreadable = { code: errorCode(error), path: relative(folder, path).replace(/\\/g, "/"), count: 1 };
  };
  if (isFolderGone(folder)) return null;
  const extensions = opts.extensions?.length ? opts.extensions.map((ext) => ext.toLowerCase()) : null;
  const excluded = new Set((opts.exclude ?? []).map(pathKey));
  const lines: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      // What cannot be read is named in the result, never counted as empty
      if (!isGone(error)) noteUnreadable(dir, error);
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const rel = relative(folder, path).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (!isSkippedDir(entry.name) && !excluded.has(pathKey(rel))) walk(path);
      } else if (entry.isFile()) {
        if (extensions && !extensions.includes(extname(entry.name).toLowerCase())) continue;
        try {
          const stat = statSync(path);
          lines.push(`${rel}|${stat.size}|${Math.trunc(stat.mtimeMs)}`);
        } catch (error) {
          // Removed between listing and stat: it is simply not part of the folder now.
          if (!isGone(error)) noteUnreadable(path, error);
        }
      }
    }
  };
  walk(folder);
  const isEmpty = !unreadable && lines.length === 0 && readdirSync(folder).every((name) => name.startsWith("."));
  // A drive that went away during the walk looks like a folder with fewer documents
  if (isFolderGone(folder)) return null;
  lines.sort();
  return { fingerprint: sha256(lines.join("\n")), docCount: lines.length, ...(isEmpty ? { isEmpty } : {}), ...(unreadable ? { unreadable } : {}) };
}

/** True when nothing is at the path (or no folder); a folder that only refuses to be read is not gone. */
function isFolderGone(folder: string): boolean {
  try {
    return !statSync(folder).isDirectory();
  } catch (error) {
    return isGone(error);
  }
}
