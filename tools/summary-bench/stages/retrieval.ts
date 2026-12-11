// retrieval: can a later search question find the right summary page? Dense (Ollama embeddings) and lexical (BM25) page-level ranks.
// Corpus per prompt x model: the sampled sessions' summaries, plus stored worklog pages of other sessions as distractors.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { intFlag } from "../lib/args.ts";
import type { Env } from "../lib/env.ts";
import { bm25, chunkPage, dot, Embedder, rankOf } from "../lib/search.ts";
import { contentRoot } from "../../../src/maintenance/worklog.ts";
import type { QuestionSet } from "./questions.ts";
import type { SampleSession } from "./sample.ts";
import type { SummaryRecord } from "./summarize.ts";

export interface RetrievalRow {
  model: string;
  prompt: string;
  /** B = sample only, A<n> = sample + n stored distractors, Aall = every stored page. */
  corpus: string;
  mode: "dense" | "lex";
  /** One rank per question, in the order of retrieval.json "questions". */
  ranks: number[];
}

function rng(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** Stored worklog pages (read only) of sessions outside the sample, front matter removed. */
function storedPages(root: string, exclude: Set<string>): { id: string; text: string }[] {
  const dir = join(root, "worklog");
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith(".md")) files.push(p);
    }
  };
  walk(dir);
  const pages: { id: string; text: string }[] = [];
  for (const f of files.sort()) {
    const text = readFileSync(f, "utf8");
    const id = text.match(/^session_id:\s*['"]?([^'"\n]+)/m)?.[1];
    if (!id || exclude.has(id)) continue;
    pages.push({ id, text: text.slice(text.indexOf("\n---", 4) + 4).trim() });
  }
  return pages;
}

export async function runRetrieval(env: Env): Promise<void> {
  const sample = env.store.read<SampleSession[]>("sample.json", []);
  const summaries = env.store.read<SummaryRecord[]>("summaries.json", []);
  const questions = env.store.read<QuestionSet[]>("questions.json", []).flatMap((o) => o.items.map((it) => ({ sid: o.sid, q: it.q, qgen: o.qgen, evidence: it.evidence })));
  if (!questions.length) throw new Error("no questions: run the questions stage first");
  const nDistr = intFlag(env.args, "distractors", 40);
  const rand = rng(7);
  const all = storedPages(contentRoot(env.ctx), new Set(sample.map((s) => s.id)));
  const some = all.map((p) => ({ p, r: rand() })).sort((a, b) => a.r - b.r).slice(0, nDistr).map((x) => x.p);
  const corpora: [string, { id: string; text: string }[]][] = [["B", []], [`A${some.length}`, some], ["Aall", all]];
  console.log(`retrieval: ${questions.length} questions, distractor pages ${some.length} (all ${all.length})`);
  const embedder = new Embedder(env.ollamaUrl, env.embeddingModel);
  const qv = await embedder.embed(questions.map((q) => q.q));
  const rows: RetrievalRow[] = [];
  for (const m of env.models) for (const p of env.prompts) {
    const pages = sample.map((s) => {
      const text = summaries.find((r) => r.sid === s.id && r.prompt === p.name && r.model === m.label)?.text;
      return { id: s.id, text: `# [업무] ${s.title}\n\n- 작업 폴더: ${s.cwd}\n\n${text ?? "(요약 없음)"}` };
    });
    for (const [corpus, extra] of corpora) {
      const docs = [...pages, ...extra];
      const chunks = docs.flatMap((d, di) => chunkPage(d.text).map((text) => ({ di, text })));
      const cv = await embedder.embed(chunks.map((c) => c.text));
      const lex = bm25(chunks.map((c) => c.text));
      const rank = { dense: [] as number[], lex: [] as number[] };
      questions.forEach((q, qi) => {
        const target = docs.findIndex((d) => d.id === q.sid);
        for (const mode of ["dense", "lex"] as const) {
          const scores = mode === "dense" ? cv.map((v) => dot(v, qv[qi]!)) : lex(q.q);
          const page = new Array<number>(docs.length).fill(-Infinity);
          chunks.forEach((c, ci) => { if (scores[ci]! > page[c.di]!) page[c.di] = scores[ci]!; });
          rank[mode].push(rankOf(page, target));
        }
      });
      for (const mode of ["dense", "lex"] as const) rows.push({ model: m.label, prompt: p.name, corpus, mode, ranks: rank[mode] });
    }
  }
  env.store.write("retrieval.json", { questions, rows, embeddingModel: env.embeddingModel, distractors: some.length, storedPages: all.length });
  console.log(`retrieval: ${rows.length} rows written`);
}
