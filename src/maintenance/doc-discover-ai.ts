// AI refinement of the folder candidates: sends only metadata (masked paths, counts, file names) to the configured
// OpenAI-compatible chat model in small batches (a few in flight at once), asks for a JSON decision per folder and
// merges every answer into the rule-based list as it arrives. A batch that fails keeps the rule result for its
// folders and says why; the other batches' answers are used. Earlier answers for identical folders are reused.

import type { DiscoverAiBatch, DiscoverAiInfo, DiscoverCandidate } from "../core/contract-discover.ts";
import { m } from "../core/i18n.ts";
import type { Ctx } from "../core/context.ts";
import { cleanDiscoverConfig } from "../core/discover-defaults.ts";
import type { FetchLike } from "../serve/probes.ts";
import { AiFailure, answerText, emptyInfo, openTransport, postAdaptive, type Transport } from "./doc-discover-ai-transport.ts";
import { candidateSignature, type AiAnswerCache } from "./doc-discover-ai-cache.ts";
import { parseAnswer, type AiDecision } from "./doc-discover-json.ts";
import { buildPrompt, RESPONSE_SCHEMA, RETRY_NOTICE, type Masking } from "./doc-discover-prompt.ts";
import { compareCandidates } from "./doc-discover-score.ts";

export const MAX_AI_CANDIDATES = 60;
const PREVIEW_CHARS = 2400;

export interface AiRefineDeps {
  fetch?: FetchLike;
  /** Test seam; default: the stored API key. */
  apiKey?: () => Promise<string | null>;
  signal: AbortSignal;
  timeoutMs?: number;
  batchSize?: number;
  parallel?: number;
  maxCandidates?: number;
  seed?: number;
  noThinking?: boolean;
  /** Earlier answers; read before asking and filled with new ones. */
  cache?: AiAnswerCache;
  clock?: () => number;
  /** After every change: the candidates so far (rule result where the AI has not answered) and the progress. */
  onProgress?: (update: AiRefineOutcome) => void;
}

export interface AiRefineOutcome {
  candidates: DiscoverCandidate[];
  info: DiscoverAiInfo;
  preview: string | null;
}

/** One batch: one retry with another order after an unreadable answer. */
async function askBatch(transport: Transport, batch: DiscoverCandidate[], masking: Masking, seed: number, first: { preview: string | null }): Promise<Map<string, AiDecision>> {
  const ids = new Set(batch.map((candidate) => candidate.id));
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = buildPrompt(batch, masking, seed + attempt);
    first.preview ??= prompt.userContent.slice(0, PREVIEW_CHARS);
    const messages = attempt === 0 ? prompt.messages : [...prompt.messages, { role: "user" as const, content: RETRY_NOTICE }];
    const reply = await postAdaptive(transport, messages);
    if (reply.status === 401 || reply.status === 403) throw new AiFailure(m("discover.keyRejected", { status: reply.status }), true);
    if (reply.status >= 400) throw new AiFailure(m("discover.serverError", { status: reply.status }));
    const parsed = parseAnswer(answerText(reply.text), ids);
    if (parsed && parsed.decisions.size > 0) return parsed.decisions;
  }
  throw new AiFailure(m("discover.unreadable"));
}

/** Folders that look the same (same count and file names) are asked once; the answer applies to all of them. */
function groupDuplicates(candidates: DiscoverCandidate[]): { sent: DiscoverCandidate[]; representative: Map<string, string> } {
  const sent: DiscoverCandidate[] = [];
  const representative = new Map<string, string>();
  const byShape = new Map<string, DiscoverCandidate>();
  for (const candidate of candidates) {
    const shape = `${candidate.mdCount}|${candidate.sampleFiles.join(",")}|${candidate.kind}`;
    const first = candidate.sampleFiles.length ? byShape.get(shape) : undefined;
    if (first) representative.set(candidate.id, first.id);
    else {
      byShape.set(shape, candidate);
      sent.push(candidate);
    }
  }
  return { sent, representative };
}

function apply(candidate: DiscoverCandidate, decision: AiDecision): DiscoverCandidate {
  return {
    ...candidate,
    recommend: decision.recommend,
    category: decision.category,
    reason: decision.reason || candidate.reason,
    sourceName: decision.sourceName ?? candidate.sourceName,
    decidedBy: "ai",
    confidence: decision.confidence,
  };
}

/**
 * Asks the chat model about the folders the AI has not decided yet (the top candidates only) and reports every step
 * through onProgress. Always returns a usable list: rule results where the AI did not answer.
 */
export async function refineWithAi(candidates: DiscoverCandidate[], ctx: Ctx, deps: AiRefineDeps): Promise<AiRefineOutcome> {
  const config = cleanDiscoverConfig(ctx.config.discover);
  const clock = deps.clock ?? Date.now;
  const opened = await openTransport(ctx, deps, { timeoutMs: config.aiTimeoutSeconds * 1000, noThinking: config.aiNoThinking }, { name: "doc_folders", body: RESPONSE_SCHEMA });
  if (!opened.ok) return { candidates, info: emptyInfo("skipped", opened.reason), preview: null };
  const { transport } = opened;
  const { model, url, timeoutMs } = transport;

  const top = candidates.filter((candidate) => candidate.decidedBy !== "ai").slice(0, deps.maxCandidates ?? MAX_AI_CANDIDATES);
  const { sent, representative } = groupDuplicates(top);
  const decisions = new Map<string, AiDecision>();
  const signatures = new Map(sent.map((candidate) => [candidate.id, candidateSignature(candidate, model)]));
  let cached = 0;
  const toAsk = sent.filter((candidate) => {
    const hit = deps.cache?.get(signatures.get(candidate.id)!);
    if (hit) decisions.set(candidate.id, hit);
    if (hit) cached++;
    return !hit;
  });
  const size = deps.batchSize ?? config.aiBatchSize;
  const batches: DiscoverCandidate[][] = [];
  for (let start = 0; start < toAsk.length; start += size) batches.push(toAsk.slice(start, start + size));
  const batchList: DiscoverAiBatch[] = batches.map((batch, index) => ({ index: index + 1, size: batch.length, status: "queued", startedAt: null, seconds: null, reason: null }));
  const parallel = Math.max(1, deps.parallel ?? config.aiParallel);
  const preview = { preview: null as string | null };
  const masking: Masking = { home: ctx.home, names: [ctx.env.USERNAME, ctx.env.USER] };

  const copiesOf = (id: string) => representative.get(id) ?? id;
  const answered = () => candidates.filter((candidate) => candidate.decidedBy === "ai" || decisions.has(copiesOf(candidate.id))).length;
  const merged = () => candidates.map((candidate) => {
    const decision = decisions.get(copiesOf(candidate.id));
    return decision && candidate.decidedBy !== "ai" ? apply(candidate, decision) : candidate;
  }).sort(compareCandidates);
  const aiInfo = (status: DiscoverAiInfo["status"], reason: string | null): DiscoverAiInfo => ({ status, reason, model: opened.modelName, endpoint: url, candidatesSent: sent.length, batches: batches.length, cached, timeoutSeconds: Math.round(timeoutMs / 1000), parallel, batchList: batchList.map((batch) => ({ ...batch })) });
  const report = (status: DiscoverAiInfo["status"], reason: string | null) => deps.onProgress?.({ candidates: merged(), info: aiInfo(status, reason), preview: preview.preview });

  report("running", null);
  let halted: string | null = null;
  let next = 0;
  async function worker(): Promise<void> {
    while (next < batches.length && !deps.signal.aborted) {
      const index = next++;
      const entry = batchList[index];
      if (halted) {
        Object.assign(entry, { status: "failed", seconds: 0, reason: halted });
        report("running", null);
        continue;
      }
      const started = clock();
      Object.assign(entry, { status: "running", startedAt: new Date(started).toISOString() });
      report("running", null);
      try {
        const got = await askBatch(transport, batches[index], masking, deps.seed ?? 1, preview);
        for (const [id, decision] of got) {
          decisions.set(id, decision);
          deps.cache?.set(signatures.get(id)!, decision);
        }
        Object.assign(entry, { status: "done", seconds: Math.round((clock() - started) / 1000) });
      } catch (error) {
        // An AiFailure is this batch's reason to keep the rule result; anything else (a cancel, a bug) keeps propagating.
        if (!(error instanceof AiFailure)) throw error;
        if (error.fatal) halted = error.message;
        Object.assign(entry, { status: "failed", seconds: Math.round((clock() - started) / 1000), reason: error.message });
      }
      report("running", null);
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, batches.length) }, worker));

  const failed = batchList.filter((batch) => batch.status === "failed");
  const total = top.length;
  const got = answered() - candidates.filter((candidate) => candidate.decidedBy === "ai").length;
  const finalInfo = (() => {
    if (got >= total) return aiInfo("used", null);
    if (got === 0) return aiInfo("fallback", failed[0]?.reason ?? m("discover.noneDecided"));
    return aiInfo("partial", failed.length ? m("discover.requestsFailed", { count: failed.length }) : m("discover.partial"));
  })();
  return { candidates: merged(), info: finalInfo, preview: preview.preview };
}
