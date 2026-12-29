// The document folder model of config.json: each entry is a folder (or a one-level "*" pattern), the gbrain source
// it imports into and the file extensions that count as documents. Also the one-time conversion of the older
// docsFolders / ingest.sourceFolders / ingest.copyDocs* settings into that model.

import { isDirectory } from "./fsutil.ts";
import { readdirSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, win32 } from "node:path";
import { m } from "./i18n.ts";

export interface DocsFolder {
  /** Absolute folder path; one whole segment may be "*" (every subfolder at that level, e.g. D:/wt/*\/docs). */
  path: string;
  /** gbrain source the folder imports into. */
  source: string;
  /** File extensions counted as documents (lower case, with the dot). */
  extensions: string[];
  /** Subfolders (relative to path) left out of change detection and counts, e.g. a stale copy kept on disk. */
  exclude?: string[];
  /** The copy folder of the older copy setting, when an exclude entry came from it: that one does not hold the folder back. */
  copyFolder?: string;
}

/** Extensions gbrain import reads as markdown pages. */
export const DOC_EXTENSIONS = [".md", ".mdx"];
export const DEFAULT_DOC_EXTENSIONS = [".md"];

const SOURCE_PATTERN = /^[A-Za-z0-9_-]+$/;
const LEGACY_INGEST_KEYS = ["sourceFolders", "copyDocsRoots", "copyDocsTarget"];
const isWindows = process.platform === "win32";

/** Comparison key of a path: forward slashes, no trailing slash, case-folded on Windows. */
export function pathKey(path: string): string {
  const clean = path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return isWindows ? clean.toLowerCase() : clean;
}

export function isWildcard(path: string): boolean {
  return path.replace(/\\/g, "/").split("/").includes("*");
}

/** Why a folder path cannot be registered, or null when it can. */
export function docsPathProblem(path: string): string | null {
  const clean = path.trim();
  if (!clean) return m("docs-folders.01");
  const segments = clean.replace(/\\/g, "/").split("/");
  if (segments.filter((segment) => segment.includes("*")).length > 1) return m("docs-folders.02");
  if (segments.some((segment) => segment.includes("*") && segment !== "*")) return m("docs-folders.03");
  // Saved paths are Windows paths; judge them as such on every platform (CI runs on Linux).
  if (!win32.isAbsolute(clean.replace("*", "x")) || segments[0] === "*") return m("docs-folders.04");
  return null;
}

/** Path up to the "*" (the whole path without one), as a comparison key. */
function prefixKey(path: string): string {
  const key = pathKey(path);
  const star = key.indexOf("*");
  return (star < 0 ? key : key.slice(0, star)).replace(/\/+$/, "");
}

/** Why registering path would index documents twice (a registered folder lies below it or holds it), or null. */
export function overlapProblem(path: string, registered: string[]): string | null {
  const mine = prefixKey(path);
  if (!mine) return null;
  const below = registered.filter((entry) => prefixKey(entry).startsWith(`${mine}/`)).length;
  if (below) return m("docs-folders.overlapBelow", { count: below });
  const inside = registered.find((entry) => !isWildcard(entry) && mine.startsWith(`${prefixKey(entry)}/`));
  return inside ? m("docs-folders.overlapInside", { folder: inside }) : null;
}

function cleanExtensions(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_DOC_EXTENSIONS];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const ext = item.trim().toLowerCase();
    const dotted = ext.startsWith(".") ? ext : `.${ext}`;
    if (DOC_EXTENSIONS.includes(dotted) && !out.includes(dotted)) out.push(dotted);
  }
  return out.length ? out : [...DEFAULT_DOC_EXTENSIONS];
}

/** One entry from config.json (a bare path string or an object) with defaults filled in; null when unusable. */
export function normalizeDocsFolder(value: unknown, defaultSource: string): DocsFolder | null {
  const input = typeof value === "string" ? { path: value } : value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!input || typeof input.path !== "string" || !input.path.trim()) return null;
  const source = typeof input.source === "string" && SOURCE_PATTERN.test(input.source.trim()) ? input.source.trim() : defaultSource;
  const entry: DocsFolder = { path: input.path.trim(), source, extensions: cleanExtensions(input.extensions) };
  const exclude = Array.isArray(input.exclude) ? input.exclude.filter((item): item is string => typeof item === "string" && !!item.trim()).map((item) => item.trim()) : [];
  if (exclude.length) entry.exclude = exclude;
  if (typeof input.copyFolder === "string" && input.copyFolder.trim()) entry.copyFolder = input.copyFolder.trim();
  return entry;
}

/** Normalized entries without duplicates (same source and path). */
export function normalizeDocsFolders(values: unknown, defaultSource: string): DocsFolder[] {
  const out: DocsFolder[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(values) ? values : []) {
    const entry = normalizeDocsFolder(value, defaultSource);
    if (!entry) continue;
    const key = `${entry.source}|${pathKey(entry.path)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** child relative to parent ("a/b"), or null when child is not strictly inside parent. */
function insideOf(parent: string, child: string): string | null {
  const rel = relative(resolve(parent), resolve(child));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.replace(/\\/g, "/");
}

/** The exclude entry that still is the one the copy setting left; one that was edited since is the person's own. */
export function copyExclude(entry: Pick<DocsFolder, "path" | "exclude" | "copyFolder">): string | undefined {
  const rel = entry.copyFolder ? insideOf(entry.path, entry.copyFolder) : null;
  return entry.exclude?.find((item) => item === rel);
}

/**
 * A settings file converted before the origin was recorded: the copy of the older file kept at the conversion shows it.
 * Only an entry that the same conversion would add now is marked.
 */
export function confirmCopyFolders(folders: DocsFolder[], original: Record<string, unknown>): void {
  if (!migrateDocsConfig(original)) return;
  for (const old of original.docsFolders as DocsFolder[]) {
    const entry = folders.find((item) => item.source === old.source && pathKey(item.path) === pathKey(old.path));
    if (entry && !entry.copyFolder && old.copyFolder) entry.copyFolder = old.copyFolder;
  }
}

/**
 * Convert the older settings in a raw config.json object, in place. Returns true when anything changed.
 * - docsFolders strings become entries of ingest.source; "source=folder" items of ingest.sourceFolders become entries of that source.
 * - ingest.copyDocsRoots patterns are registered directly (source ingest.source, .md): the originals are indexed, not a copy.
 * - ingest.copyDocsTarget is no longer written. When it lies inside a docs folder it becomes an exclude of that entry;
 *   an entry that is exactly the copy folder is dropped. The copy folder itself stays on disk.
 */
export function migrateDocsConfig(raw: Record<string, unknown>): boolean {
  const ingest = raw.ingest && typeof raw.ingest === "object" && !Array.isArray(raw.ingest) ? (raw.ingest as Record<string, unknown>) : null;
  const hasLegacyKeys = !!ingest && LEGACY_INGEST_KEYS.some((key) => key in ingest);
  const hasStringEntries = Array.isArray(raw.docsFolders) && raw.docsFolders.some((item) => typeof item === "string");
  if (!hasLegacyKeys && !hasStringEntries) return false;

  const defaultSource = typeof ingest?.source === "string" && ingest.source.trim() ? ingest.source.trim() : "common";
  const items: unknown[] = Array.isArray(raw.docsFolders) ? [...raw.docsFolders] : [];
  for (const item of Array.isArray(ingest?.sourceFolders) ? ingest.sourceFolders : []) {
    if (typeof item !== "string") continue;
    const eq = item.indexOf("=");
    if (eq <= 0) continue;
    items.push({ path: item.slice(eq + 1).trim(), source: item.slice(0, eq).trim() });
  }
  const copyRoots = Array.isArray(ingest?.copyDocsRoots) ? ingest.copyDocsRoots.filter((item): item is string => typeof item === "string" && !!item.trim()) : [];
  const copyTarget = typeof ingest?.copyDocsTarget === "string" && ingest.copyDocsTarget.trim() ? ingest.copyDocsTarget.trim() : null;
  // The copy only ever happened when both were set; a lone target is a leftover setting with no folder behind it.
  const staleCopy = copyRoots.length && copyTarget ? copyTarget : null;
  for (const root of copyRoots) items.push({ path: root, source: defaultSource, extensions: [".md"] });

  let entries = normalizeDocsFolders(items, defaultSource);
  if (staleCopy) {
    entries = entries.filter((entry) => pathKey(entry.path) !== pathKey(staleCopy));
    for (const entry of entries) {
      if (isWildcard(entry.path)) continue;
      const rel = insideOf(entry.path, staleCopy);
      if (!rel) continue;
      const exclude = entry.exclude ?? [];
      if (exclude.some((item) => pathKey(item) === pathKey(rel))) continue;
      entry.exclude = [...exclude, rel];
      entry.copyFolder = staleCopy;
    }
  }
  raw.docsFolders = entries;
  if (ingest) for (const key of LEGACY_INGEST_KEYS) delete ingest[key];
  return true;
}

/**
 * Folders a docs path stands for. A plain path is returned as given (missing or not, so it can be reported);
 * a "*" segment expands to every subfolder at that level whose remainder exists, sorted by name.
 */
export function expandDocsPath(path: string): string[] {
  const segments = path.trim().replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  const star = segments.indexOf("*");
  if (star < 0) return [path.trim()];
  const parent = segments.slice(0, star).join("/");
  const rest = segments.slice(star + 1).join("/");
  let names: string[];
  try {
    names = readdirSync(parent).sort();
  } catch {
    // The parent of the "*" is missing or unreadable: the pattern matches nothing now.
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const child = `${parent}/${name}`;
    if (!isDirectory(child)) continue;
    const folder = rest ? `${child}/${rest}` : child;
    if (isDirectory(folder)) out.push(folder);
  }
  return out;
}
