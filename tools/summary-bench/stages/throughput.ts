// throughput: the same sampled sessions at several parallelism levels per model; wall time, latency percentiles and failures per level.
// Models run one after the other. Levels above --max-parallel (hard cap 6 in total) are skipped, never clamped silently.

import { intFlag, listFlag } from "../lib/args.ts";
import { chat } from "../lib/call.ts";
import type { Env } from "../lib/env.ts";
import { HARD_PARALLEL_CAP } from "../lib/env.ts";
import { pool, type ChatResult } from "../lib/gateway.ts";
import { truncateTranscript } from "../../../src/maintenance/worklog.ts";
import type { SampleSession } from "./sample.ts";

export interface ThroughputLevel {
  model: string;
  prompt: string;
  /** Position in the ladder (the same level can appear twice to show drift). */
  step: number;
  parallel: number;
  start: string;
  wallMs: number;
  calls: { sid: string; ms: number; ok: boolean; err: string; backend: string; completionTokens: number }[];
}

export async function runThroughput(env: Env): Promise<void> {
  const sample = env.store.read<SampleSession[]>("sample.json", []);
  if (sample.length === 0) throw new Error("no sample.json: run the sample stage first");
  const wanted = (listFlag(env.args, "levels") ?? ["1", "2", "3", "4", "6", "3"]).map(Number);
  const limit = Math.min(env.maxParallel, HARD_PARALLEL_CAP);
  const levels = wanted.filter((p) => p >= 1 && p <= limit);
  if (levels.length < wanted.length) console.log(`levels above ${limit} skipped (raise --max-parallel, hard cap ${HARD_PARALLEL_CAP})`);
  const prompt = env.prompts.find((p) => p.name === env.args.flags.get("tp-prompt")) ?? env.prompts[0]!;
  const timeout = intFlag(env.args, "timeout", 600);
  const results = env.store.read<ThroughputLevel[]>("throughput.json", []);
  let nonce = results.length * 1000;
  for (const m of env.models) {
    for (let step = 0; step < levels.length; step++) {
      if (results.some((r) => r.model === m.label && r.step === step)) continue;
      const parallel = levels[step]!;
      const start = new Date().toISOString();
      const t0 = Date.now();
      // A unique prefix per call defeats the gateway's prefix cache, so each call pays full prefill like a new session.
      const calls = await pool(sample, parallel, async (s) => {
        const input = truncateTranscript(s.transcript, 60000);
        const r: ChatResult = await chat(env, m.id, `[#${++nonce}] ${prompt.text}`, `=== 대화 기록 ===\n${input}`, timeout);
        return { sid: s.id, ms: r.ms, ok: r.ok, err: r.err, backend: r.backend, completionTokens: r.completionTokens };
      });
      results.push({ model: m.label, prompt: prompt.name, step, parallel, start, wallMs: Date.now() - t0, calls });
      env.store.write("throughput.json", results);
      console.log(`${m.label} p=${parallel} wall ${Math.round((Date.now() - t0) / 1000)}s failures ${calls.filter((c) => !c.ok).length}/${calls.length}`);
    }
  }
}
