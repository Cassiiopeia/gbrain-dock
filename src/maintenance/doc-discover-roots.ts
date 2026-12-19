// Where the scan starts, in priority order: the user's known folders and OneDrive first, then the folders
// people usually clone repositories into, then the fixed drives (only their likely folders, then the rest).

import { readdir, stat } from "node:fs/promises";
import type { DiscoverConfig } from "../core/discover-defaults.ts";
import { isUncPath, joinPath, normalizePath, pathKeyOf, toFsPath } from "./doc-discover-paths.ts";
import type { DiscoverPlatform } from "./doc-discover-platform.ts";
import type { RootPlan } from "./doc-discover-types.ts";

/** Folder names under the profile that usually hold clones or work files. */
export const HOME_WORK_DIRS = new Set([
  "source", "repos", "repo", "dev", "work", "projects", "project", "git", "github", "gitlab", "code", "src", "workspace", "workspaces",
  "\uc18c\uc2a4", "\ud504\ub85c\uc81d\ud2b8", "\uc5c5\ubb34", "\uac1c\ubc1c", "\uc791\uc5c5",
]);

/** Folder names (outside repositories) worth reading before the rest of a drive. */
const HOT_NAMES = new Set([
  ...HOME_WORK_DIRS, "sources", "works", "develop", "wt", "worktree", "worktrees", "docs", "doc", "notes", "note", "wiki", "documents",
  "\ubb38\uc11c", "\ub178\ud2b8", "\uba54\ubaa8", "\uc790\ub8cc",
]);

export function isHotDirName(name: string): boolean {
  const lower = name.toLowerCase();
  return HOT_NAMES.has(lower) || lower.includes("worktree");
}

async function isDirectory(path: string): Promise<boolean> {
  const fsPath = toFsPath(path);
  if (!fsPath) return false;
  try {
    return (await stat(fsPath)).isDirectory();
  } catch {
    // A known folder that does not exist (never created, offline share) is simply not scanned.
    return false;
  }
}

async function workDirsOfHome(home: string): Promise<string[]> {
  const fsPath = toFsPath(home);
  if (!fsPath) return [];
  try {
    const entries = await readdir(fsPath, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && HOME_WORK_DIRS.has(entry.name.toLowerCase())).map((entry) => joinPath(home, entry.name)).sort();
  } catch {
    // An unreadable profile folder has no work folders to prioritize; the sweep reports what it could not read.
    return [];
  }
}

/** The start folders of a scan. Network (UNC) paths (WSL shares included) and own-data folders (isInternalFolder) are never used. */
export async function planRoots(platform: DiscoverPlatform, config: DiscoverConfig, isInternalFolder: (path: string) => boolean = () => false): Promise<RootPlan> {
  const known = platform.knownFolders();
  const candidates = [known.documents, known.desktop, ...platform.oneDriveRoots(), ...(await workDirsOfHome(known.home)), known.downloads, ...config.extraRoots];
  const priority: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const path = normalizePath(candidate);
    const key = pathKeyOf(path);
    // A configured extra root inside engine data or a hidden tool folder is left out
    if (seen.has(key) || isUncPath(path) || isInternalFolder(path) || !(await isDirectory(path))) continue;
    seen.add(key);
    priority.push(path);
  }
  const drives = platform.fixedDrives().map(normalizePath).filter((root) => !isUncPath(root));
  return { priority, drives, sweep: [normalizePath(known.home)] };
}
