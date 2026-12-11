// summarize: every prompt x model x sampled session, one call at a time so the timings are comparable.
// A failed or malformed first answer gets the production repair attempt; a failed call also gets one long retry to obtain a text.

import type { Env, PromptEntry } from "../lib/env.ts";
import { chat } from "../lib/call.ts";
import type { ChatResult } from "../lib/gateway.ts";
import { chineseMixRatio, defectsOf } from "../lib/format.ts";
import { intFlag } from "../lib/args.ts";
import { pool } from "../lib/gateway.ts";
import { truncateTranscript } from "../../../src/maintenance/worklog.ts";
import type { SampleSession } from "./sample.ts";

export interface SummaryRecord {
  sid: string;
  prompt: string;
  model: string;
  inChars: number;
  truncated: boolean;
  first: ChatResult;
  repair: ChatResult | null;
  retry: ChatResult | null;
  /** The text production would store: better of first and repair, or the retry text. */
  text: string | null;
}

const MAX_CHARS = 60000;

function repairNote(prompt: PromptEntry, first: string): string {
  const titles = prompt.headings.map((h) => `'${h}'`).join(", ");
  const china = chineseMixRatio(first) > 0.03 ? " 한자와 중국어 문장 없이 한국어로만 쓴다." : "";
  return `\n\n[주의] 이전 답은 형식이 맞지 않았다. 한국어로, 제목은 ${titles} ${prompt.headings.length}개를 이 표기 그대로 써서 다시 작성하라.${china}`;
}

export async function runSummarize(env: Env): Promise<void> {
  const sample = env.store.read<SampleSession[]>("sample.json", []);
  if (sample.length === 0) throw new Error("no sample.json: run the sample stage first");
  const timeout = intFlag(env.args, "timeout", 600);
  const parallel = Math.min(env.maxParallel, intFlag(env.args, "parallel", 1));
  if (parallel > 1) console.log(`note: --parallel ${parallel} makes the per-call timings reflect shared load`);
  const records = env.store.read<SummaryRecord[]>("summaries.json", []);
  const done = new Set(records.map((r) => `${r.sid}|${r.prompt}|${r.model}`));
  const jobs: { s: SampleSession; p: PromptEntry; m: (typeof env.models)[number] }[] = [];
  for (const s of sample) for (const p of env.prompts) for (const m of env.models) if (!done.has(`${s.id}|${p.name}|${m.label}`)) jobs.push({ s, p, m });
  console.log(`summarize: ${jobs.length} calls to do, ${records.length} done`);
  await pool(jobs, parallel, async ({ s, p, m }) => {
    const input = truncateTranscript(s.transcript, MAX_CHARS);
    const user = (extra: string) => `=== 대화 기록 ===\n${input}${extra}`;
    const first = await chat(env, m.id, p.text, user(""), timeout);
    let repair: ChatResult | null = null;
    let retry: ChatResult | null = null;
    if (first.ok && defectsOf(first.content, p.headings) > 0) repair = await chat(env, m.id, p.text, user(repairNote(p, first.content)), timeout);
    if (!first.ok) retry = await chat(env, m.id, p.text, user(""), timeout * 2);
    const cands = [first, repair].filter((c): c is ChatResult => !!c?.ok);
    cands.sort((a, b) => defectsOf(a.content, p.headings) - defectsOf(b.content, p.headings));
    const text = cands[0]?.content ?? (retry?.ok ? retry.content : null);
    records.push({ sid: s.id, prompt: p.name, model: m.label, inChars: input.length, truncated: s.transcript.length > MAX_CHARS, first, repair, retry, text });
    env.store.write("summaries.json", records);
    console.log(`${new Date().toISOString().slice(11, 19)} ${s.id.slice(0, 8)} ${p.name} ${m.label} ${first.ok ? `${Math.round(first.ms / 1000)}s` : first.err}${repair ? " (repair)" : ""}`);
  });
}
