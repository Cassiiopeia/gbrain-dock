// From the folders the scan found to the folders worth proposing: nested document folders are merged into the
// one that covers them, folders that are already registered are dropped, the same folder of sibling git
// worktrees becomes one "*" pattern (doc-discover-consolidate) and third-party documentation is marked.

import type { DiscoverConfig } from "../core/discover-defaults.ts";
import { consolidate } from "./doc-discover-consolidate.ts";
import { baseName, isInside, normalizePath, parentOf, pathKeyOf } from "./doc-discover-paths.ts";
import { thirdPartyReason } from "./doc-discover-thirdparty.ts";
import { SAMPLE_FILES, type DirInfo, type RepoInfo } from "./doc-discover-types.ts";

export const MIN_MD = 3;

/** A folder (or "*" pattern) proposed for indexing, before scoring. */
export interface Rolled {
  path: string;
  kind: "folder" | "pattern";
  md: number;
  noise: number;
  bytes: number;
  newestMs: number;
  recent: number;
  names: string[];
  repoRoot: string | null;
  repoName: string | null;
  members: number;
  memberPaths: string[];
  /** Why the folder looks like someone else's library or framework documentation; null or unset when it does not. */
  thirdParty?: string | null;
}

function fromInfo(info: DirInfo): Rolled {
  return { path: info.path, kind: "folder", md: info.md, noise: info.noise, bytes: info.bytes, newestMs: info.newestMs, recent: info.recent, names: [...info.names], repoRoot: info.repoRoot, repoName: info.repoRoot ? baseName(info.repoRoot) : null, members: 1, memberPaths: [info.path] };
}

function absorb(into: Rolled, from: Rolled): void {
  const prefix = from.path.slice(into.path.length).replace(/^\/+/, "");
  into.md += from.md;
  into.noise += from.noise;
  into.bytes += from.bytes;
  into.newestMs = Math.max(into.newestMs, from.newestMs);
  into.recent += from.recent;
  for (const name of from.names) if (into.names.length < SAMPLE_FILES) into.names.push(prefix ? `${prefix}/${name}` : name);
  into.repoRoot ??= from.repoRoot;
  into.repoName ??= from.repoName;
}

function depthOf(path: string): number {
  return path.split("/").length;
}

/** Whether a registered docs path (may hold one "*" segment, any slashes) covers path: equal to it or a folder above it. */
export function isCoveredBy(path: string, registered: string): boolean {
  const target = pathKeyOf(path).split("/");
  const entry = pathKeyOf(registered).split("/");
  if (entry.length > target.length) return false;
  return entry.every((segment, index) => segment === "*" || segment === target[index]);
}

/** Whether a registered docs path lies below path. Registering path would index that folder's documents twice. */
export function containsRegistered(path: string, registered: string): boolean {
  const target = pathKeyOf(path).split("/");
  const entry = pathKeyOf(registered).split("/");
  if (entry.length <= target.length) return false;
  return target.every((segment, index) => entry[index] === "*" || entry[index] === segment);
}

/** A proposal is dropped when a registered path already covers it or lies below it (the folder would be indexed twice). */
export function overlapsRegistered(path: string, registered: string[]): boolean {
  return registered.some((entry) => isCoveredBy(path, entry) || containsRegistered(path, entry));
}

function isRepoRoot(repos: Map<string, RepoInfo>, path: string): boolean {
  return repos.has(pathKeyOf(path));
}

/** Folders that hold only a few documents but sit above two or more document folders become one folder with all of them. */
function lift(nodes: Map<string, Rolled>, all: Map<string, DirInfo>, repos: Map<string, RepoInfo>, docDirs: Set<string>): void {
  for (let round = 0; round < 12; round++) {
    const groups = new Map<string, Rolled[]>();
    for (const node of nodes.values()) {
      const parent = parentOf(node.path);
      if (!parent || !parentOf(parent) || isRepoRoot(repos, parent)) continue;
      const bucket = groups.get(pathKeyOf(parent)) ?? [];
      bucket.push(node);
      groups.set(pathKeyOf(parent), bucket);
    }
    let changed = false;
    for (const children of groups.values()) {
      if (children.length < 2) continue;
      const parent = parentOf(children[0].path)!;
      const own = all.get(pathKeyOf(parent));
      if (!own && !docDirs.has(baseName(parent).toLowerCase())) continue;
      if (own && own.md < 1 && !docDirs.has(baseName(parent).toLowerCase())) continue;
      const lifted: Rolled = own ? fromInfo(own) : { path: parent, kind: "folder", md: 0, noise: 0, bytes: 0, newestMs: 0, recent: 0, names: [], repoRoot: null, repoName: null, members: 1, memberPaths: [parent] };
      for (const child of children) {
        absorb(lifted, child);
        nodes.delete(pathKeyOf(child.path));
      }
      nodes.set(pathKeyOf(lifted.path), lifted);
      changed = true;
    }
    if (!changed) return;
  }
}

/** A document folder below another document folder is part of it (not across a git repository root). */
function fold(nodes: Map<string, Rolled>, repos: Map<string, RepoInfo>): void {
  const ordered = [...nodes.values()].sort((a, b) => depthOf(b.path) - depthOf(a.path));
  for (const node of ordered) {
    let ancestor = parentOf(node.path);
    while (ancestor) {
      const host = nodes.get(pathKeyOf(ancestor));
      if (host) {
        if (!isRepoRoot(repos, host.path)) {
          absorb(host, node);
          nodes.delete(pathKeyOf(node.path));
        }
        break;
      }
      ancestor = parentOf(ancestor);
    }
  }
}

/** The git repository (its root path) a path lies in, or null. */
function repoRootOf(path: string, repos: Map<string, RepoInfo>): string | null {
  let best: string | null = null;
  for (const repo of repos.values()) if (isInside(path, repo.path) && (!best || repo.path.length > best.length)) best = repo.path;
  return best;
}

/** A proposal that another proposal (not a repository root, which would pull in the whole repository) already covers is a duplicate row. */
function dropCovered(nodes: Rolled[]): Rolled[] {
  return nodes.filter((node) => !nodes.some((other) => other !== node && other.repoRoot !== other.path && pathKeyOf(other.path) !== pathKeyOf(node.path) && isCoveredBy(node.path, other.path)));
}

function markThirdParty(node: Rolled, all: Map<string, DirInfo>, repos: Map<string, RepoInfo>): Rolled {
  const root = node.repoRoot ?? repoRootOf(node.memberPaths[0] ?? node.path, repos);
  const rootFiles = root ? (all.get(pathKeyOf(root))?.names ?? []) : [];
  return { ...node, thirdParty: thirdPartyReason(node.path, root, rootFiles) };
}

/** The proposal list for the folders a scan found; registered are the docs paths already in config.docsFolders; proposals they cover or that hold them are dropped. */
export function rollUp(infos: DirInfo[], repos: Map<string, RepoInfo>, registered: string[], config: Pick<DiscoverConfig, "repoDocDirs">): Rolled[] {
  const all = new Map<string, DirInfo>();
  for (const info of infos) all.set(pathKeyOf(info.path), { ...info, path: normalizePath(info.path) });
  const nodes = new Map<string, Rolled>();
  for (const info of all.values()) if (info.md >= MIN_MD) nodes.set(pathKeyOf(info.path), fromInfo(info));
  const docDirs = new Set(config.repoDocDirs);
  lift(nodes, all, repos, docDirs);
  fold(nodes, repos);
  const open = [...nodes.values()].filter((node) => node.md >= MIN_MD && !overlapsRegistered(node.path, registered));
  const merged = consolidate(open, all.values(), repos, (folder) => overlapsRegistered(folder, registered)).filter((node) => !overlapsRegistered(node.path, registered));
  return dropCovered(merged).map((node) => markThirdParty(node, all, repos));
}
