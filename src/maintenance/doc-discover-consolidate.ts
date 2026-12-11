// From the nodes of one scan to as few proposals as still say everything: sibling worktrees (or clones) holding the same
// folder become one "<parent>/*/<rest>" pattern, and sibling folders below one parent folder inside a repository
// ("docs/team/report", "docs/team/notes") become that parent. Ingesting a folder includes its subfolders,
// so the broadest folder that holds only documents is the one proposed. Counts are summed from the scan's folder list.

import { baseName, isInside, joinPath, parentOf, pathKeyOf } from "./doc-discover-paths.ts";
import type { Rolled } from "./doc-discover-rollup.ts";
import { SAMPLE_FILES, type DirInfo, type RepoInfo } from "./doc-discover-types.ts";

const WORKTREE_PARENT = /work.?tree|(^|[-_ ])wt($|[-_ ])|branches|trees/i;
/** A folder is lifted to a parent only when the parent is at least this many levels below the repository root ("docs/team"; never "docs"). */
const MIN_LIFT_DEPTH = 2;

interface Group {
  /** Folder holding the sibling worktrees; null for a repository that is not part of such a set. */
  parent: string | null;
  roots: string[];
  /** Folders below the repository roots the nodes of this group sit at (original spelling, no leading slash). */
  rels: string[];
}

function relativeTo(path: string, root: string): string {
  return path.slice(root.length).replace(/^\/+/, "");
}

/** Repositories side by side in one folder that are linked worktrees or sit in a folder named like a worktree set. */
function worktreeSets(repos: Map<string, RepoInfo>): Map<string, string[]> {
  const byParent = new Map<string, RepoInfo[]>();
  for (const repo of repos.values()) {
    const parent = parentOf(repo.path);
    if (!parent) continue;
    byParent.set(pathKeyOf(parent), [...(byParent.get(pathKeyOf(parent)) ?? []), repo]);
  }
  const sets = new Map<string, string[]>();
  for (const [key, members] of byParent) {
    const parent = parentOf(members[0].path)!;
    if (members.length >= 2 && (members.some((repo) => repo.gitIsFile) || WORKTREE_PARENT.test(baseName(parent)))) sets.set(key, members.map((repo) => repo.path));
  }
  return sets;
}

/** The folder each of the relative paths ends up as: the shortest ancestor (at least MIN_LIFT_DEPTH deep) that two or more of them share, else the path itself. */
export function liftRelatives(rels: string[]): Map<string, string> {
  const below = new Map<string, Set<string>>();
  for (const rel of rels) {
    const segments = rel.split("/");
    for (let depth = MIN_LIFT_DEPTH; depth <= segments.length; depth++) {
      const ancestor = segments.slice(0, depth).join("/").toLowerCase();
      below.set(ancestor, (below.get(ancestor) ?? new Set<string>()).add(rel.toLowerCase()));
    }
  }
  const lifted = new Map<string, string>();
  const spelling = new Map<string, string>();
  for (const rel of rels) {
    const segments = rel.split("/");
    let target = rel;
    for (let depth = MIN_LIFT_DEPTH; depth < segments.length; depth++) {
      if ((below.get(segments.slice(0, depth).join("/").toLowerCase())?.size ?? 0) >= 2) {
        target = segments.slice(0, depth).join("/");
        break;
      }
    }
    // The same folder spelled in another case in another worktree is one folder (first spelling kept).
    const first = spelling.get(target.toLowerCase()) ?? target;
    spelling.set(target.toLowerCase(), first);
    lifted.set(rel, first);
  }
  return lifted;
}

/** One proposal for the folder rel below each of the roots, with the sums of all documents below it. */
function build(group: Group, rel: string, byRepo: Map<string, DirInfo[]>, isTaken: (folder: string) => boolean): Rolled | null {
  const members: { root: string; folder: string; infos: DirInfo[]; newestMs: number }[] = [];
  for (const root of group.roots) {
    const folder = joinPath(root, rel);
    if (isTaken(folder)) continue;
    const infos = (byRepo.get(pathKeyOf(root)) ?? []).filter((info) => isInside(info.path, folder));
    if (infos.length) members.push({ root, folder, infos, newestMs: Math.max(...infos.map((info) => info.newestMs)) });
  }
  if (!members.length) return null;
  const pattern = group.parent !== null && members.length >= 2;
  const newest = [...members].sort((a, b) => b.newestMs - a.newestMs)[0];
  const names: string[] = [];
  for (const info of [...newest.infos].sort((a, b) => a.path.localeCompare(b.path))) {
    const prefix = relativeTo(info.path, newest.folder);
    for (const name of info.names) if (names.length < SAMPLE_FILES) names.push(prefix ? `${prefix}/${name}` : name);
  }
  const all = members.flatMap((member) => member.infos);
  const lead = pattern ? group.parent! : newest.root;
  return {
    path: pattern ? joinPath(joinPath(group.parent!, "*"), rel) : newest.folder,
    kind: pattern ? "pattern" : "folder",
    md: all.reduce((sum, info) => sum + info.md, 0),
    noise: all.reduce((sum, info) => sum + info.noise, 0),
    bytes: all.reduce((sum, info) => sum + info.bytes, 0),
    newestMs: Math.max(...all.map((info) => info.newestMs)),
    recent: all.reduce((sum, info) => sum + info.recent, 0),
    names,
    repoRoot: pattern ? null : newest.root,
    repoName: baseName(lead),
    members: members.length,
    memberPaths: members.map((member) => member.folder),
  };
}

/**
 * The final proposals: nodes inside a repository are grouped per set of sibling worktrees (or per repository), lifted to
 * the shared parent folder and rebuilt from the scan's folder list (folders isTaken says are registered already are left out of it); nodes outside a repository and repository roots stay.
 */
export function consolidate(nodes: Rolled[], infos: Iterable<DirInfo>, repos: Map<string, RepoInfo>, isTaken: (folder: string) => boolean): Rolled[] {
  const sets = worktreeSets(repos);
  const byRepo = new Map<string, DirInfo[]>();
  for (const info of infos) if (info.repoRoot) byRepo.set(pathKeyOf(info.repoRoot), [...(byRepo.get(pathKeyOf(info.repoRoot)) ?? []), info]);

  const groups = new Map<string, Group>();
  const kept: Rolled[] = [];
  for (const node of nodes) {
    const root = node.repoRoot;
    if (!root || !isInside(node.path, root) || pathKeyOf(node.path) === pathKeyOf(root)) {
      kept.push(node);
      continue;
    }
    const parent = parentOf(root);
    const siblings = parent ? sets.get(pathKeyOf(parent)) : undefined;
    const key = siblings ? `set|${pathKeyOf(parent!)}` : `repo|${pathKeyOf(root)}`;
    const group = groups.get(key) ?? { parent: siblings ? parent : null, roots: siblings ?? [root], rels: [] };
    group.rels.push(relativeTo(node.path, root));
    groups.set(key, group);
  }

  const out = [...kept];
  for (const group of groups.values()) {
    const lifted = liftRelatives([...new Set(group.rels)]);
    for (const rel of new Set(lifted.values())) {
      const proposal = build(group, rel, byRepo, isTaken);
      if (proposal) out.push(proposal);
    }
  }
  return out;
}
