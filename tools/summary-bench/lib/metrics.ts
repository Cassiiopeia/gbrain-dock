// Turns the stage result files of one run into a flat metrics document (what the report prints and the next report diffs against).

import { entities, isChineseMixed, section } from "./format.ts";
import { mean, percentile } from "./gateway.ts";
import type { Store } from "./store.ts";
import type { PromptEntry } from "./env.ts";
import type { Verdict } from "../stages/faithfulness.ts";
import type { RetrievalRow } from "../stages/retrieval.ts";
import type { SampleSession } from "../stages/sample.ts";
import type { SummaryRecord } from "../stages/summarize.ts";
import type { ThroughputLevel } from "../stages/throughput.ts";

export interface Metrics {
  run: string;
  sessions: number;
  backends: Record<string, string[]>;
  speed: Record<string, { calls: number; failures: number; timeouts: number; p50: number; p95: number; outTokens: number; reasoningTokens: number; compliance: number; chineseMix: number }>;
  byPrompt: Record<string, { n: number; chars: number; leadChars: number; leadEntities: number; compliance: number; chineseMix: number; failures: number }>;
  throughput: Record<string, { parallel: number; step: number; wallS: number; okPerMin: number; p50: number; p95: number; failures: number; timeouts: number }[]>;
  faithfulness: Record<string, Record<string, { summaries: number; flaggedPerSummary: number; flaggedPerClaim: number; lead: number; parseFailures: number }>>;
  retrieval: Record<string, { n: number; hit1: number; hit3: number; mrr: number }>;
}

const sec = (ms: number) => ms / 1000;
const rate = (a: number, b: number) => (b ? a / b : 0);

export function computeMetrics(run: string, store: Store, prompts: PromptEntry[]): Metrics {
  const sample = store.read<SampleSession[]>("sample.json", []);
  const records = store.read<SummaryRecord[]>("summaries.json", []);
  const headings = new Map(prompts.map((p) => [p.name, p.headings]));
  const m: Metrics = { run, sessions: sample.length, backends: {}, speed: {}, byPrompt: {}, throughput: {}, faithfulness: {}, retrieval: {} };
  const models = [...new Set(records.map((r) => r.model))];
  for (const model of models) {
    const rs = records.filter((r) => r.model === model);
    const firsts = rs.map((r) => r.first);
    const okCalls = firsts.filter((c) => c.ok);
    m.backends[model] = [...new Set(firsts.map((c) => c.backend).filter(Boolean))];
    m.speed[model] = {
      calls: rs.length,
      failures: firsts.length - okCalls.length,
      timeouts: firsts.filter((c) => c.err.startsWith("timeout")).length,
      p50: sec(percentile(okCalls.map((c) => c.ms), 0.5)),
      p95: sec(percentile(okCalls.map((c) => c.ms), 0.95)),
      outTokens: mean(okCalls.map((c) => c.completionTokens)),
      reasoningTokens: mean(okCalls.map((c) => c.reasoningTokens)),
      compliance: rate(rs.filter((r) => r.first.ok && (headings.get(r.prompt) ?? []).every((h) => r.first.content.includes(h))).length, rs.length),
      chineseMix: rate(rs.filter((r) => r.first.ok && isChineseMixed(r.first.content)).length, rs.length),
    };
    for (const p of prompts) {
      const ps = rs.filter((r) => r.prompt === p.name);
      const texts = ps.filter((r) => r.text);
      const leads = texts.map((r) => section(r.text!, p.headings[0] ?? ""));
      m.byPrompt[`${model}|${p.name}`] = {
        n: ps.length,
        chars: mean(texts.map((r) => r.text!.length)),
        leadChars: mean(leads.map((l) => l.length)),
        leadEntities: mean(leads.map((l) => entities(l).size)),
        compliance: rate(ps.filter((r) => r.first.ok && p.headings.every((h) => r.first.content.includes(h))).length, ps.length),
        chineseMix: rate(ps.filter((r) => r.first.ok && isChineseMixed(r.first.content)).length, ps.length),
        failures: ps.filter((r) => !r.first.ok).length,
      };
    }
  }
  for (const lv of store.read<ThroughputLevel[]>("throughput.json", [])) {
    const ok = lv.calls.filter((c) => c.ok);
    (m.throughput[lv.model] ??= []).push({
      parallel: lv.parallel,
      step: lv.step,
      wallS: lv.wallMs / 1000,
      okPerMin: ok.length / (lv.wallMs / 60000),
      p50: sec(percentile(ok.map((c) => c.ms), 0.5)),
      p95: sec(percentile(ok.map((c) => c.ms), 0.95)),
      failures: lv.calls.length - ok.length,
      timeouts: lv.calls.filter((c) => c.err.startsWith("timeout")).length,
    });
  }
  const verdicts = store.read<Verdict[]>("faithfulness.json", []);
  for (const key of new Set(verdicts.map((v) => `${v.model}|${v.prompt}`))) {
    const byJudge: Metrics["faithfulness"][string] = {};
    for (const judge of new Set(verdicts.map((v) => v.judge))) {
      const vs = verdicts.filter((v) => `${v.model}|${v.prompt}` === key && v.judge === judge);
      const parsed = vs.filter((v) => !v.err);
      const leads = vs.filter((v) => v.lead >= 0).map((v) => v.lead);
      byJudge[judge] = {
        summaries: parsed.length,
        flaggedPerSummary: mean(parsed.map((v) => v.flagged.length)),
        flaggedPerClaim: rate(parsed.reduce((a, v) => a + v.flagged.length, 0), parsed.reduce((a, v) => a + v.total, 0)),
        lead: mean(leads),
        parseFailures: vs.length - parsed.length,
      };
    }
    m.faithfulness[key] = byJudge;
  }
  const retrieval = store.read<{ rows: RetrievalRow[] }>("retrieval.json", { rows: [] });
  for (const r of retrieval.rows) {
    m.retrieval[`${r.model}|${r.prompt}|${r.corpus}|${r.mode}`] = {
      n: r.ranks.length,
      hit1: rate(r.ranks.filter((x) => x <= 1).length, r.ranks.length),
      hit3: rate(r.ranks.filter((x) => x <= 3).length, r.ranks.length),
      mrr: mean(r.ranks.map((x) => 1 / x)),
    };
  }
  return m;
}
