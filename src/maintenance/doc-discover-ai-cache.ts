// Answers of the AI step kept per folder signature, so asking again about a folder that looks the same costs no request.
// The signature is a hash (no path is stored); a new prompt version, another model or another folder content gives another one.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DiscoverCandidate } from "../core/contract-discover.ts";
import type { Ctx } from "../core/context.ts";
import type { AiDecision } from "./doc-discover-json.ts";
import { MERGE_PROMPT_VERSION } from "./doc-discover-merge-prompt.ts";
import type { MergeAnswer } from "./doc-discover-merge-json.ts";
import { PROMPT_VERSION } from "./doc-discover-prompt.ts";

const FILE_VERSION = 1;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 3000;

export interface AiAnswerCache {
  get(signature: string): AiDecision | undefined;
  set(signature: string, decision: AiDecision): void;
  /** The pattern proposal made for exactly this list of folders (see mergeSignature). */
  getMerge(signature: string): MergeAnswer | undefined;
  setMerge(signature: string, answer: MergeAnswer): void;
  size(): number;
  save(): Promise<void>;
}

export function aiCachePath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "docs-discover-ai-cache.json");
}

/** Same folder (path, document count, newest month, file names) asked with the same prompt and model: same signature. */
export function candidateSignature(candidate: DiscoverCandidate, model: string): string {
  const parts = [PROMPT_VERSION, model, candidate.path.toLowerCase(), candidate.kind, candidate.mdCount, candidate.newestAt?.slice(0, 7) ?? "", candidate.repo ?? "", candidate.sampleFiles.join("|")];
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex");
}

/** The signature of one pattern proposal: the exact message the model gets (which holds every folder's path, counts, file names and verdict), the model and the prompt version. */
export function mergeSignature(userContent: string, model: string): string {
  return createHash("sha1").update(JSON.stringify([MERGE_PROMPT_VERSION, model, userContent])).digest("hex");
}

interface Entry {
  d?: AiDecision;
  m?: MergeAnswer;
  at: number;
}

export function loadAiCache(path: string, now: () => number): AiAnswerCache {
  const entries = new Map<string, Entry>();
  if (existsSync(path)) {
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as { version?: number; entries?: Record<string, Entry> };
      if (raw.version === FILE_VERSION && raw.entries) for (const [key, entry] of Object.entries(raw.entries)) if (now() - entry.at < TTL_MS) entries.set(key, entry);
    } catch {
      // A damaged cache is only a saving of requests: start empty.
    }
  }
  const put = (signature: string, entry: Entry) => {
    if (entries.size >= MAX_ENTRIES && !entries.has(signature)) entries.delete(entries.keys().next().value as string);
    entries.set(signature, entry);
  };
  return {
    get: (signature) => entries.get(signature)?.d,
    set: (signature, decision) => put(signature, { d: decision, at: now() }),
    getMerge: (signature) => entries.get(signature)?.m,
    setMerge: (signature, answer) => put(signature, { m: answer, at: now() }),
    size: () => entries.size,
    async save() {
      const tempPath = `${path}.tmp`;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(tempPath, JSON.stringify({ version: FILE_VERSION, entries: Object.fromEntries(entries) }));
      await rename(tempPath, path);
    },
  };
}
