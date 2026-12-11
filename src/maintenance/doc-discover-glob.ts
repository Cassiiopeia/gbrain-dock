// Patterns proposed for several folders: the pattern is built from the folders' own paths (never from text the model
// wrote) and checked on the disk before it is shown: it must match real folders, hold documents, and stay small enough
// to read in a moment. The measured counts replace the sums of the folders it stands for.

import { docsPathProblem } from "../core/docs-folders.ts";
import { m } from "../core/i18n.ts";
import { isNoiseFileName } from "./doc-discover-noise.ts";
import { joinPath, normalizePath, pathKeyOf, toFsPath } from "./doc-discover-paths.ts";
import { DAY_MS, RECENT_DAYS, SAMPLE_FILES, type FsOps } from "./doc-discover-types.ts";

/** Folders a "*" may stand for, folders read and files stat-ed in all, before the pattern counts as too broad to be one proposal. */
export const MAX_GLOB_MEMBERS = 400;
export const MAX_GLOB_DIRS = 4000;
const MAX_GLOB_STATS = 3000;
const STAT_PER_DIR = 300;

/** The one folder or "*" pattern standing for all the paths: their common leading folders with the one differing segment as "*". Null when no single pattern fits. */
export function globOfPaths(paths: string[]): string | null {
  const parts = paths.map((path) => normalizePath(path).split("/"));
  const length = Math.min(...parts.map((segments) => segments.length));
  const out: string[] = [];
  let star = false;
  for (let index = 0; index < length; index++) {
    const column = parts.map((segments) => segments[index]);
    const concrete = new Set(column.filter((segment) => segment !== "*").map((segment) => segment.toLowerCase()));
    const hasStar = column.includes("*");
    if (!hasStar && concrete.size === 1) {
      out.push(column[0]);
      continue;
    }
    if (star) break;
    star = true;
    out.push("*");
  }
  if (out[out.length - 1] === "*") out.pop();
  if (out.length < 2) return null;
  const glob = out.join("/");
  return docsPathProblem(glob) ? null : glob;
}

/** Whether two folders or patterns can stand for the same folder or one for a folder inside the other ("*" matches any one segment on either side). */
export function globsOverlap(a: string, b: string): boolean {
  const left = pathKeyOf(a).split("/");
  const right = pathKeyOf(b).split("/");
  return Array.from({ length: Math.min(left.length, right.length) }).every((_, index) => left[index] === "*" || right[index] === "*" || left[index] === right[index]);
}

export interface Measured {
  /** The existing folders the glob stands for that hold at least one document. */
  dirs: string[];
  md: number;
  noise: number;
  bytes: number;
  newestMs: number;
  recent: number;
  names: string[];
}

export interface MeasureDeps {
  fs: FsOps;
  extensions: readonly string[];
  signal: AbortSignal;
  nowMs: number;
}

export type MeasureResult = { ok: true; measured: Measured } | { ok: false; reason: string };

async function listDirs(fs: FsOps, path: string): Promise<string[] | null> {
  const fsPath = toFsPath(path);
  if (!fsPath) return null;
  try {
    return (await fs.readdir(fsPath)).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith(".")).map((entry) => entry.name);
  } catch {
    // A parent that cannot be read matches nothing; the caller reports that the pattern found no folder.
    return null;
  }
}

/** The folders a glob stands for: itself, or every direct subfolder of the part before its "*" with the rest appended. */
async function expand(glob: string, fs: FsOps): Promise<string[] | "wide"> {
  const segments = glob.split("/");
  const star = segments.indexOf("*");
  if (star < 0) return [glob];
  const parent = normalizePath(segments.slice(0, star).join("/") || "/");
  const rest = segments.slice(star + 1).join("/");
  const names = (await listDirs(fs, parent)) ?? [];
  if (names.length > MAX_GLOB_MEMBERS) return "wide";
  return names.sort().map((name) => (rest ? joinPath(joinPath(parent, name), rest) : joinPath(parent, name)));
}

/** Reads every folder the glob stands for (the way the import does: documents of every depth, dot folders and node_modules left out) and sums what is in them. */
export async function measureGlob(glob: string, deps: MeasureDeps): Promise<MeasureResult> {
  const folders = await expand(glob, deps.fs);
  if (folders === "wide") return { ok: false, reason: m("discover.tooWide", { max: MAX_GLOB_MEMBERS }) };
  const extensions = new Set(deps.extensions);
  const recentSince = deps.nowMs - RECENT_DAYS * DAY_MS;
  const total: Measured = { dirs: [], md: 0, noise: 0, bytes: 0, newestMs: 0, recent: 0, names: [] };
  let visited = 0;
  let statted = 0;
  let best = { newestMs: -1, names: [] as string[] };
  for (const folder of folders) {
    const member = { md: 0, newestMs: 0, names: [] as string[] };
    const queue = [folder];
    while (queue.length) {
      if (deps.signal.aborted) return { ok: false, reason: m("discover.cancelled") };
      if (++visited > MAX_GLOB_DIRS) return { ok: false, reason: m("discover.tooManyDirs") };
      const dir = queue.pop()!;
      const fsPath = toFsPath(dir);
      let entries;
      try {
        entries = fsPath ? await deps.fs.readdir(fsPath) : null;
      } catch {
        // An unreadable subfolder is left out, the import would not read it either.
        entries = null;
      }
      if (!entries) continue;
      const files: string[] = [];
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (!entry.name.startsWith(".") && entry.name !== "node_modules") queue.push(joinPath(dir, entry.name));
        } else if (entry.isFile()) {
          const dot = entry.name.lastIndexOf(".");
          if (dot > 0 && extensions.has(entry.name.slice(dot).toLowerCase())) files.push(entry.name);
        }
      }
      if (!files.length) continue;
      files.sort();
      total.md += files.length;
      member.md += files.length;
      total.noise += files.filter(isNoiseFileName).length;
      const prefix = dir === folder ? "" : `${dir.slice(folder.length + 1)}/`;
      for (const name of files) if (member.names.length < SAMPLE_FILES) member.names.push(`${prefix}${name}`);
      for (const name of files.slice(0, STAT_PER_DIR)) {
        if (statted++ >= MAX_GLOB_STATS) break;
        try {
          const info = await deps.fs.stat(toFsPath(joinPath(dir, name)) ?? joinPath(dir, name));
          total.bytes += info.size;
          total.newestMs = Math.max(total.newestMs, info.mtimeMs);
          member.newestMs = Math.max(member.newestMs, info.mtimeMs);
          if (info.mtimeMs >= recentSince) total.recent++;
        } catch {
          // A file that vanished or is locked still counts as a document; only its size and time are unknown.
        }
      }
    }
    if (member.md) {
      total.dirs.push(folder);
      if (member.newestMs > best.newestMs) best = { newestMs: member.newestMs, names: member.names };
    }
  }
  total.names = best.names;
  return total.md ? { ok: true, measured: total } : { ok: false, reason: m("discover.noDocFolders") };
}

/** The part of a glob before its "*" (the whole path when there is none), the folder every match lies in. */
export function globBase(glob: string): string {
  const segments = glob.split("/");
  const star = segments.indexOf("*");
  return star < 0 ? glob : normalizePath(segments.slice(0, star).join("/") || "/");
}
