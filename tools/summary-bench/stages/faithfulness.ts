// faithfulness: every model judges every summary against the transcript the summarizer saw (flagged claims), and rates the lead block alone.

import { intFlag } from "../lib/args.ts";
import { chat } from "../lib/call.ts";
import type { Env } from "../lib/env.ts";
import { pool } from "../lib/gateway.ts";
import { section } from "../lib/format.ts";
import { truncateTranscript } from "../../../src/maintenance/worklog.ts";
import type { SampleSession } from "./sample.ts";
import type { SummaryRecord } from "./summarize.ts";

export interface Verdict {
  sid: string;
  prompt: string;
  model: string;
  judge: string;
  total: number;
  flagged: { claim: string; type: string; reason: string; evidence: string }[];
  /** 0-3: can the lead block alone tell repo/topic/result (0 = no, 3 = fully). -1 when not rated. */
  lead: number;
  err: string;
}

const SYSTEM =
  "너는 요약의 사실성을 검증하는 엄격한 검수자다. 대화 기록(원문)과 그것을 요약한 글이 주어진다.\n" +
  "요약의 모든 사실 주장(한 일, 원인·발견, 결정, 일감/레포/파일/명령/숫자, 질문과 답, 상태)을 하나씩 원문과 대조한다.\n" +
  "문제 유형은 둘뿐이다:\n" +
  "- unsupported: 원문에 근거가 없거나 원문과 다른 내용(이름·숫자·경로·사건을 지어냈거나 틀림).\n" +
  "- overstated: 원문에서는 추측·미확인·미완료·실패·보류인데 요약은 '확인됨', 완료, 확정, 성공처럼 단정함. '(확인됨)' 표시나 '상태: 완료'가 원문 근거보다 강한 경우 포함.\n" +
  "원문의 표현을 바꿔 말한 것, 원문에서 합리적으로 도출되는 정리는 문제가 아니다. 애매하면 문제로 세지 않는다.\n" +
  '출력은 JSON 하나만: {"total_claims": 검증한 주장 수(정수), "flagged": [{"claim":"요약의 해당 문장 일부","type":"unsupported|overstated","reason":"왜 문제인지 한 문장","transcript_evidence":"원문에서 찾은 가장 가까운 구절(없으면 빈 문자열)"}]}. 코드블록 없이.';

const LEAD_SYSTEM =
  "검색 결과 화면에는 어떤 업무 요약의 맨 위 블록만 보인다. 그 블록만 읽은 사람이 (1) 어느 레포·시스템의 일인지 (2) 무슨 작업·문제인지 (3) 결과가 어땠는지를 알 수 있는지 0~3점으로 매긴다. " +
  "0: 거의 알 수 없음, 1: 한 가지만 알 수 있음, 2: 두 가지, 3: 세 가지 모두 구체적인 이름과 함께 알 수 있음. 출력은 숫자 한 글자만.";

function parseVerdict(text: string): { total: number; flagged: Verdict["flagged"] } | null {
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const flagged = (Array.isArray(j.flagged) ? j.flagged : []).map((f: Record<string, unknown>) => ({ claim: String(f.claim ?? ""), type: String(f.type ?? ""), reason: String(f.reason ?? ""), evidence: String(f.transcript_evidence ?? "") }));
    return { total: Number(j.total_claims) || 0, flagged };
  } catch {
    // Not JSON: the caller retries once and then records the parse failure.
    return null;
  }
}

export async function runFaithfulness(env: Env): Promise<void> {
  const sample = new Map(env.store.read<SampleSession[]>("sample.json", []).map((s) => [s.id, s]));
  const records = env.store.read<SummaryRecord[]>("summaries.json", []).filter((r) => r.text);
  const timeout = intFlag(env.args, "timeout", 900);
  const out = env.store.read<Verdict[]>("faithfulness.json", []);
  const jobs = records.flatMap((r) => env.models.filter((j) => !out.some((v) => v.sid === r.sid && v.prompt === r.prompt && v.model === r.model && v.judge === j.label)).map((j) => ({ r, j })));
  console.log(`faithfulness: ${jobs.length} judgements to do`);
  await pool(jobs, env.maxParallel, async ({ r, j }) => {
    const transcript = truncateTranscript(sample.get(r.sid)!.transcript, 60000);
    const heading = env.prompts.find((p) => p.name === r.prompt)?.headings[0] ?? "";
    let parsed: ReturnType<typeof parseVerdict> = null;
    let err = "";
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      const res = await chat(env, j.id, SYSTEM, `=== 원문 ===\n${transcript}\n\n=== 요약 ===\n${r.text}`, timeout);
      parsed = res.ok ? parseVerdict(res.content) : null;
      err = res.ok ? "parse" : res.err;
    }
    const lead = section(r.text!, heading);
    const leadRes = lead ? await chat(env, j.id, LEAD_SYSTEM, `${heading}\n${lead}`, 300) : null;
    const rating = leadRes?.ok ? Number(leadRes.content.match(/[0-3]/)?.[0] ?? -1) : -1;
    out.push({ sid: r.sid, prompt: r.prompt, model: r.model, judge: j.label, total: parsed?.total ?? 0, flagged: parsed?.flagged ?? [], lead: rating, err: parsed ? "" : err });
    env.store.write("faithfulness.json", out);
    console.log(`${r.sid.slice(0, 8)} ${r.prompt} ${r.model} by ${j.label}: ${parsed ? `${parsed.flagged.length}/${parsed.total}` : err} lead=${rating}`);
  });
}
