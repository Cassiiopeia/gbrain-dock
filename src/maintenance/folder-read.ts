// Reading a documents folder: its fingerprint, and what could not be read with the reason in words.

import { readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { DOC_EXTENSIONS } from "../core/docs-folders.ts";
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

/** Codes of a folder that is not imported because of its left-out part: documents in it, or an entry that cannot be matched. */
export const LEFT_OUT_CODE = "LEFT_OUT";
export const LEFT_OUT_UNCLEAR_CODE = "LEFT_OUT_UNCLEAR";

export function unreadableText({ code, path, count }: UnreadablePart): string {
  if (code === EMPTIED_CODE) return m("folder-read.emptied");
  if (code === LEFT_OUT_CODE) return m("folder-read.leftOut", { count, path });
  if (code === LEFT_OUT_UNCLEAR_CODE) return m("folder-read.leftOutUnclear", { path });
  const reason = reasonText(code);
  return path ? m("folder-read.some", { count, path, reason }) : m("folder-read.all", { reason });
}

/** What gbrain can bring in from a folder: markdown, and pictures on a brain with picture search on. */
const IMPORTABLE_EXTENSIONS = [...DOC_EXTENSIONS, ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".heif", ".avif"];

/** Comparison form of a path below a folder. Case is ignored everywhere: leaving out too much is safer than too little. */
export function leftOutKey(path: string): string {
  return path.replace(/\\/g, "/").normalize("NFC").toLowerCase();
}

/** An exclude entry as a path below `folder`; null when it cannot be matched against files (a pattern, "..", nothing). */
export function excludedPath(folder: string, entry: string): string | null {
  let path = leftOutKey(entry.trim()).replace(/(\/\*{1,2})+\/?$/, "");
  const root = `${leftOutKey(folder).replace(/\/+$/, "")}/`;
  if (path.startsWith(root)) path = path.slice(root.length);
  path = path.replace(/^(\.?\/)+/, "").replace(/\/+$/, "");
  return !path || path.includes("*") || path.split("/").some((part) => part === "." || part === "..") ? null : path;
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
  /** Set when the folder must not be imported: gbrain takes a whole folder, so what is left out would get in with the rest. */
  leftOut?: UnreadablePart;
  /** Files in the left-out copy folder: they come in with the folder, as before. */
  copyDocs?: number;
}

/**
 * Folder > sha256 of the sorted "relativePath|size|mtimeMs" and document count; null when missing, unreadable parts named.
 * Without extensions every file counts; excluded subfolders are left out of both, and what gbrain could import from them is reported.
 */
export function scanFolder(folder: string, opts: { extensions?: string[]; exclude?: string[]; fromCopy?: string } = {}): FolderScan | null {
  let unreadable: UnreadablePart | undefined;
  const noteUnreadable = (path: string, error: unknown) => {
    if (unreadable) unreadable.count++;
    else unreadable = { code: errorCode(error), path: relative(folder, path).replace(/\\/g, "/"), count: 1 };
  };
  if (isFolderGone(folder)) return null;
  const extensions = opts.extensions?.length ? opts.extensions.map((ext) => ext.toLowerCase()) : null;
  const excluded = new Set<string>();
  const copies = new Set<string>();
  let unclear: string | undefined;
  let copyDocs = 0;
  for (const entry of opts.exclude ?? []) {
    const path = excludedPath(folder, entry);
    if (path === null) unclear ??= entry;
    else (entry === opts.fromCopy ? copies : excluded).add(path);
  }
  const lines: string[] = [];
  const leftOut: string[] = [];
  // "own": left out by the person; "copy": left out only because it is the old copy folder
  const walk = (dir: string, left?: "own" | "copy") => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      // What cannot be read is named in the result, never counted as empty
      // A left-out folder that cannot be listed cannot be shown to be free of documents
      if (!isGone(error)) {
        if (left === "own") unclear ??= relative(folder, dir).replace(/\\/g, "/");
        else if (!left) noteUnreadable(dir, error);
      }
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const rel = relative(folder, path).replace(/\\/g, "/");
      const isOut = left === "own" || excluded.has(leftOutKey(rel)) ? "own" : (left ?? (copies.has(leftOutKey(rel)) ? "copy" : undefined));
      if (entry.isDirectory()) {
        if (!isSkippedDir(entry.name)) walk(path, isOut);
      } else if (entry.isFile()) {
        // Judged by what gbrain imports, not by the entry's extensions
        if (isOut) {
          if (IMPORTABLE_EXTENSIONS.includes(extname(entry.name).toLowerCase())) {
            if (isOut === "own") leftOut.push(rel);
            else copyDocs++;
          }
          continue;
        }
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
  leftOut.sort();
  const held = leftOut.length ? { code: LEFT_OUT_CODE, path: leftOut[0]!, count: leftOut.length } : unclear === undefined ? undefined : { code: LEFT_OUT_UNCLEAR_CODE, path: unclear, count: 1 };
  return { fingerprint: sha256(lines.join("\n")), docCount: lines.length, ...(isEmpty ? { isEmpty } : {}), ...(unreadable ? { unreadable } : {}), ...(held ? { leftOut: held } : {}), ...(copyDocs ? { copyDocs } : {}) };
}

/** True when nothing is at the path (or no folder); a folder that only refuses to be read is not gone. */
function isFolderGone(folder: string): boolean {
  try {
    return !statSync(folder).isDirectory();
  } catch (error) {
    return isGone(error);
  }
}
