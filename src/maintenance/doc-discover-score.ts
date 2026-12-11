// Recommendation without AI: a score from document count, recency, folder name and location, plus noise detection
// (boilerplate-only trees, templates, samples, vendored copies). The AI refinement starts from these values and may overrule them.

import type { DiscoverCandidate, DiscoverCategory } from "../core/contract-discover.ts";
import { m } from "../core/i18n.ts";
import { noiseSegment } from "./doc-discover-noise.ts";
import { baseName } from "./doc-discover-paths.ts";
import { MIN_MD, type Rolled } from "./doc-discover-rollup.ts";
import { DAY_MS } from "./doc-discover-types.ts";

export const RECOMMEND_SCORE = 40;

const DOC_NAMES = new Set(["docs", "doc", "documentation", "wiki", "manual", "manuals", "handbook", "guide", "guides", "spec", "specs", "design", "adr", "rfc", "rfcs", "\ubb38\uc11c", "\uc124\uacc4", "\uae30\ud68d", "\ub9e4\ub274\uc5bc", "\uc5c5\ubb34", "\uc5c5\ubb34\ubb38\uc11c", "\ud68c\uc758\ub85d", "\ubcf4\uace0\uc11c"]);
const NOTE_NAMES = new Set(["notes", "note", "memo", "memos", "journal", "diary", "knowledge", "vault", "zettelkasten", "obsidian", "meeting", "meetings", "\ub178\ud2b8", "\uba54\ubaa8", "\uc77c\uc9c0", "\uc5c5\ubb34\uc77c\uc9c0", "\uc9c0\uc2dd"]);

export interface Scored {
  score: number;
  category: DiscoverCategory;
  recommend: boolean;
  reason: string;
}

/** Name of the folder the proposal is about ("docs" for ".../repo/docs", and for ".../wt/*\/docs"). */
export function leafName(path: string): string {
  return baseName(path).toLowerCase();
}

/** The part of a pattern path after its "*" ("docs/team" for ".../wt/*\/docs/team"). */
function patternTail(path: string): string {
  const index = path.indexOf("/*/");
  return index < 0 ? baseName(path) : path.slice(index + 3);
}

/** A gbrain source name ([A-Za-z0-9_-]) from a repository or folder name. */
export function sourceNameFor(rolled: Pick<Rolled, "repoName" | "path">): string {
  const raw = rolled.repoName ?? baseName(rolled.path);
  const slug = raw.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).toLowerCase();
  return slug || "docs";
}

function countPoints(md: number): number {
  return Math.min(30, Math.round(10 * Math.log2(md / MIN_MD + 1)));
}

function recencyPoints(newestMs: number, recent: number, md: number, nowMs: number): number {
  if (!newestMs) return 0;
  const days = (nowMs - newestMs) / DAY_MS;
  if (days <= 30) return 25 + (recent / md >= 0.3 ? 5 : 0);
  if (days <= 180) return 15;
  if (days <= 365) return 7;
  if (days <= 730) return 2;
  return -10;
}

function noiseReason(rolled: Rolled): string | null {
  const segment = noiseSegment(rolled.path);
  if (segment) return m("discover.templateFolder", { segment });
  if (rolled.thirdParty) return rolled.thirdParty;
  if (rolled.md - rolled.noise < 2 || rolled.noise / rolled.md >= 0.8) return m("discover.onlyBasics");
  return null;
}

export function scoreRolled(rolled: Rolled, nowMs: number): Scored {
  const noise = noiseReason(rolled);
  if (noise) return { score: 5, category: "noise", recommend: false, reason: noise };
  const leaf = leafName(rolled.path);
  const isDocs = DOC_NAMES.has(leaf);
  const isNotes = NOTE_NAMES.has(leaf);
  const points = countPoints(rolled.md) + recencyPoints(rolled.newestMs, rolled.recent, rolled.md, nowMs) + (isDocs || isNotes ? 15 : 0) + (rolled.repoName ? 5 : 0) - (/\/downloads(\/|$)/i.test(rolled.path) ? 10 : 0);
  const score = Math.max(0, Math.min(100, points));
  const category: DiscoverCategory = isNotes ? "notes" : rolled.repoName ? "code_docs" : "work_docs";
  const parts: string[] = [];
  if (rolled.kind === "pattern") parts.push(m("discover.patternGroup", { members: rolled.members, kind: isDocs ? m("discover.docsFolder") : m("discover.folder"), tail: patternTail(rolled.path) }));
  else if (rolled.repoName) parts.push(m("discover.repoDocs", { repo: rolled.repoName, kind: isDocs ? m("discover.docsFolder") : m("discover.documents") }));
  else if (isNotes) parts.push(m("discover.notesFolder"));
  parts.push(m("discover.docCount", { count: rolled.md }));
  if (rolled.recent > 0) parts.push(m("discover.recentChanges", { count: rolled.recent }));
  else if (rolled.newestMs && (nowMs - rolled.newestMs) / DAY_MS > 365) parts.push(m("discover.stale"));
  return { score, category, recommend: score >= RECOMMEND_SCORE, reason: parts.join(", ") };
}

export function toCandidate(rolled: Rolled, index: number, nowMs: number): DiscoverCandidate {
  const scored = scoreRolled(rolled, nowMs);
  return {
    id: `c${index + 1}`,
    path: rolled.path,
    kind: rolled.kind,
    mdCount: rolled.md,
    totalBytes: rolled.bytes,
    newestAt: rolled.newestMs ? new Date(rolled.newestMs).toISOString() : null,
    recentCount: rolled.recent,
    sampleFiles: rolled.names,
    repo: rolled.repoName,
    members: rolled.members,
    score: scored.score,
    recommend: scored.recommend,
    category: scored.category,
    reason: scored.reason,
    sourceName: sourceNameFor(rolled),
    decidedBy: "heuristic",
    confidence: null,
  };
}

/** Best first: recommended before not, noise last, then by score and document count. */
export function compareCandidates(a: DiscoverCandidate, b: DiscoverCandidate): number {
  return Number(b.recommend) - Number(a.recommend) || Number(a.category === "noise") - Number(b.category === "noise") || b.score - a.score || b.mdCount - a.mdCount || a.path.localeCompare(b.path);
}

export function rankCandidates(rolled: Rolled[], nowMs: number, limit: number): DiscoverCandidate[] {
  return rolled
    .map((item) => toCandidate(item, 0, nowMs))
    .sort(compareCandidates)
    .slice(0, limit)
    .map((candidate, index) => ({ ...candidate, id: `c${index + 1}` }));
}
