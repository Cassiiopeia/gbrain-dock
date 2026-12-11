// The second AI step: the model sees the classified list once and names, by id, folders to unite into one "*" pattern or
// parent, folders to drop and the display order. The pattern is built from real paths and checked on disk (doc-discover-glob);
// a proposal that fails the check, or any failure, leaves the list as the rule step made it.

import type { DiscoverCandidate, DiscoverCategory, DiscoverMergeInfo } from "../core/contract-discover.ts";
import { m } from "../core/i18n.ts";
import type { Ctx } from "../core/context.ts";
import { cleanDiscoverConfig } from "../core/discover-defaults.ts";
import { AiFailure, answerText, openTransport, postAdaptive, type Transport, type TransportDeps } from "./doc-discover-ai-transport.ts";
import { mergeSignature, type AiAnswerCache } from "./doc-discover-ai-cache.ts";
import { globBase, globOfPaths, globsOverlap, measureGlob, type Measured } from "./doc-discover-glob.ts";
import { parseMergeAnswer, type MergeAnswer, type MergeGroup } from "./doc-discover-merge-json.ts";
import { buildMergePrompt, MERGE_RESPONSE_SCHEMA } from "./doc-discover-merge-prompt.ts";
import { isInside } from "./doc-discover-paths.ts";
import { type Masking, RETRY_NOTICE } from "./doc-discover-prompt.ts";
import { isCoveredBy, MIN_MD, type Rolled } from "./doc-discover-rollup.ts";
import { compareCandidates, scoreRolled, sourceNameFor } from "./doc-discover-score.ts";
import type { FsOps } from "./doc-discover-types.ts";

/** A pattern may stand for at most this many times the documents of the folders it replaces (plus a small allowance), else it pulls in unrelated documents. */
const MAX_GROWTH = 2;
const GROWTH_ALLOWANCE = 30;
const MAX_GROUPS = 20;
const NOT_ORDERED = 1_000_000;

export interface MergeDeps extends TransportDeps {
  cache?: AiAnswerCache;
  fs: FsOps;
  /** Folders the scan started from; a pattern must lie inside one of them. */
  roots: string[];
  /** Docs paths already in config.docsFolders. */
  registered: string[];
  clock: () => number;
  onProgress?: (info: DiscoverMergeInfo) => void;
}

export interface MergeOutcome {
  candidates: DiscoverCandidate[];
  merge: DiscoverMergeInfo;
}

const info = (status: DiscoverMergeInfo["status"], reason: string | null, extra: Partial<DiscoverMergeInfo> = {}): DiscoverMergeInfo => ({ status, reason, proposed: 0, accepted: 0, dropped: 0, ...extra });

async function ask(transport: Transport, messages: { role: "system" | "user"; content: string }[], ids: ReadonlySet<string>): Promise<MergeAnswer> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await postAdaptive(transport, attempt === 0 ? messages : [...messages, { role: "user", content: RETRY_NOTICE }]);
    if (reply.status === 401 || reply.status === 403) throw new AiFailure(m("discover.keyRejected", { status: reply.status }), true);
    if (reply.status >= 400) throw new AiFailure(m("discover.serverError", { status: reply.status }));
    const parsed = parseMergeAnswer(answerText(reply.text), ids);
    if (parsed) return parsed;
  }
  throw new AiFailure(m("discover.unreadable"));
}

interface Accepted {
  candidate: DiscoverCandidate;
  covered: DiscoverCandidate[];
}

/** The dominant non-noise category of the folders a pattern replaces, by document count. */
function dominantCategory(covered: DiscoverCandidate[], fallback: DiscoverCategory): DiscoverCategory {
  const weight = new Map<DiscoverCategory, number>();
  for (const candidate of covered) if (candidate.category !== "noise") weight.set(candidate.category, (weight.get(candidate.category) ?? 0) + candidate.mdCount);
  return [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

function commonRepo(covered: DiscoverCandidate[]): string | null {
  const names = new Set(covered.map((candidate) => candidate.repo));
  return names.size === 1 ? (covered[0].repo ?? null) : null;
}

function mergedCandidate(glob: string, measured: Measured, covered: DiscoverCandidate[], group: MergeGroup, nowMs: number): DiscoverCandidate {
  const rolled: Rolled = {
    path: glob,
    kind: glob.split("/").includes("*") ? "pattern" : "folder",
    md: measured.md,
    noise: measured.noise,
    bytes: measured.bytes,
    newestMs: measured.newestMs,
    recent: measured.recent,
    names: measured.names,
    repoRoot: null,
    repoName: commonRepo(covered),
    members: measured.dirs.length,
    memberPaths: measured.dirs,
  };
  const scored = scoreRolled(rolled, nowMs);
  const noise = scored.category === "noise";
  const reason = group.reason ? rolled.kind === "pattern" ? m("discover.mergeCounts", { reason: group.reason, members: rolled.members, md: measured.md }) : m("discover.mergeCountsDocs", { reason: group.reason, md: measured.md }) : scored.reason;
  return {
    id: "",
    path: glob,
    kind: rolled.kind,
    mdCount: measured.md,
    totalBytes: measured.bytes,
    newestAt: measured.newestMs ? new Date(measured.newestMs).toISOString() : null,
    recentCount: measured.recent,
    sampleFiles: measured.names,
    repo: rolled.repoName,
    members: rolled.members,
    score: scored.score,
    recommend: noise ? false : (group.recommend ?? covered.some((candidate) => candidate.recommend)),
    category: noise ? "noise" : dominantCategory(covered, scored.category),
    reason: noise ? scored.reason : reason,
    sourceName: sourceNameFor(rolled),
    decidedBy: "ai",
    confidence: "medium",
  };
}

/** Checks one proposed group against the disk; the accepted pattern, or the reason it was thrown away. */
async function verify(group: MergeGroup, rows: Map<string, DiscoverCandidate>, taken: Set<string>, all: DiscoverCandidate[], deps: MergeDeps, extensions: readonly string[]): Promise<Accepted | string> {
  const members = group.ids.filter((id) => rows.has(id) && !taken.has(id)).map((id) => rows.get(id)!);
  if (members.length < 2) return m("discover.alreadyGrouped");
  const glob = globOfPaths(members.map((member) => member.path));
  if (!glob) return m("discover.noCommonParent");
  const base = globBase(glob);
  if (!deps.roots.some((root) => isInside(base, root))) return m("discover.outside");
  if (deps.registered.some((entry) => globsOverlap(glob, entry))) return m("discover.overlaps");
  const covered = all.filter((candidate) => !taken.has(candidate.id) && (members.includes(candidate) || isCoveredBy(candidate.path, glob)));
  const measured = await measureGlob(glob, { fs: deps.fs, extensions, signal: deps.signal, nowMs: deps.clock() });
  if (!measured.ok) return measured.reason;
  if (measured.measured.md < MIN_MD) return m("discover.tooFewDocs");
  const known = covered.reduce((sum, candidate) => sum + candidate.mdCount, 0);
  if (measured.measured.md > known * MAX_GROWTH + GROWTH_ALLOWANCE) return m("discover.grew", { known, now: measured.measured.md });
  return { candidate: mergedCandidate(glob, measured.measured, covered, group, deps.clock()), covered };
}

/** The list with the verified patterns in place of the folders they unite, the model's drops applied and its order used among the recommended. */
async function apply(candidates: DiscoverCandidate[], answer: MergeAnswer, deps: MergeDeps, extensions: readonly string[]): Promise<{ candidates: DiscoverCandidate[]; accepted: number; dropped: number; rejections: string[] }> {
  const rows = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const taken = new Set<string>();
  const made: Accepted[] = [];
  const rejections: string[] = [];
  // The groups whose pattern lies highest go first, so a pattern that holds another one takes its folders before it.
  const depth = (group: MergeGroup) => globOfPaths(group.ids.flatMap((id) => rows.get(id)?.path ?? []))?.split("/").length ?? NOT_ORDERED;
  for (const group of [...answer.groups].sort((a, b) => depth(a) - depth(b)).slice(0, MAX_GROUPS)) {
    const result = await verify(group, rows, taken, candidates, deps, extensions);
    if (typeof result === "string") {
      rejections.push(result);
      continue;
    }
    made.push(result);
    for (const covered of result.covered) taken.add(covered.id);
  }
  let dropped = 0;
  for (const id of answer.drop) {
    const row = rows.get(id);
    if (!row || row.recommend || taken.has(id)) continue;
    taken.add(id);
    dropped++;
  }
  const position = new Map(answer.order.map((id, index) => [id, index]));
  const rank = new Map<DiscoverCandidate, number>();
  for (const { candidate, covered } of made) rank.set(candidate, Math.min(NOT_ORDERED, ...covered.map((item) => position.get(item.id) ?? NOT_ORDERED)));
  const kept = [...candidates.filter((candidate) => !taken.has(candidate.id)), ...made.map((item) => item.candidate)];
  for (const candidate of kept) if (!rank.has(candidate)) rank.set(candidate, position.get(candidate.id) ?? NOT_ORDERED);
  kept.sort((a, b) => Number(b.recommend) - Number(a.recommend) || (a.recommend && b.recommend ? rank.get(a)! - rank.get(b)! : 0) || compareCandidates(a, b));
  return { candidates: kept.map((candidate, index) => ({ ...candidate, id: `c${index + 1}` })), accepted: made.length, dropped, rejections };
}

function summary(proposed: number, accepted: number, dropped: number, rejections: string[]): string | null {
  if (!rejections.length) return null;
  const first = rejections[0];
  return m("discover.mergeSummary", { proposed, accepted, rejected: rejections.length, first, more: rejections.length > 1 ? m("discover.mergeSummaryMore") : "", dropped: dropped ? m("discover.mergeSummaryDropped", { count: dropped }) : "" });
}

/**
 * Asks the model for patterns over the classified list and applies what survives the disk check. Never throws for an
 * AI or disk problem: the list comes back unchanged with the reason in the result.
 */
export async function mergeWithAi(candidates: DiscoverCandidate[], ctx: Ctx, deps: MergeDeps): Promise<MergeOutcome> {
  if (candidates.length < 2) return { candidates, merge: info("skipped", m("discover.fewCandidates")) };
  const config = cleanDiscoverConfig(ctx.config.discover);
  const opened = await openTransport(ctx, deps, { timeoutMs: config.aiTimeoutSeconds * 1000, noThinking: config.aiNoThinking }, { name: "doc_folder_patterns", body: MERGE_RESPONSE_SCHEMA });
  if (!opened.ok) return { candidates, merge: info("skipped", opened.reason) };
  const masking: Masking = { home: ctx.home, names: [ctx.env.USERNAME, ctx.env.USER] };
  const prompt = buildMergePrompt(candidates, masking);
  const signature = mergeSignature(prompt.userContent, opened.transport.model);
  deps.onProgress?.(info("running", null));
  let answer = deps.cache?.getMerge(signature);
  if (!answer) {
    try {
      answer = await ask(opened.transport, prompt.messages, prompt.ids);
    } catch (error) {
      // An AiFailure is the reason the rule list stays; anything else (a cancel, a bug) keeps propagating.
      if (!(error instanceof AiFailure)) throw error;
      return { candidates, merge: info("failed", error.message) };
    }
    deps.cache?.setMerge(signature, answer);
  }
  const extensions = config.extensions;
  const applied = await apply(candidates, answer, deps, extensions);
  const proposed = answer.groups.length;
  const changed = applied.accepted > 0 || applied.dropped > 0;
  const reason = summary(proposed, applied.accepted, applied.dropped, applied.rejections);
  return { candidates: applied.candidates, merge: info(changed ? "used" : "none", reason ?? (changed ? null : m("discover.aiNothing")), { proposed, accepted: applied.accepted, dropped: applied.dropped }) };
}
