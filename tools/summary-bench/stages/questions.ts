// questions: search questions an engineer would ask later, written from the RAW transcript (not the summary) by every model.

import { intFlag } from "../lib/args.ts";
import { chat } from "../lib/call.ts";
import type { Env } from "../lib/env.ts";
import { pool } from "../lib/gateway.ts";
import type { SampleSession } from "./sample.ts";

export interface QuestionSet {
  sid: string;
  qgen: string;
  items: { q: string; evidence: string }[];
  err: string;
}

const SYSTEM =
  "너는 개발팀 엔지니어다. 몇 주 뒤에 지식 검색창(AI 에이전트가 쓰는 검색)에 이 세션에서 있었던 일을 찾으려고 질문을 입력한다고 하자.\n" +
  "아래 대화 기록을 읽고, 이 세션이 아니면 답할 수 없는 구체적인 검색 질문 3개를 써라.\n" +
  "조건: (1) 일감 번호, 결정 사항, 에러 문구, 파일·명령 이름, 원인, 수치 같은 구체적 세부를 하나 이상 겨냥한다. (2) 실제 사람이 검색창에 칠 법한 자연스러운 한국어 한 문장이다. (3) 요약문에 쓸 법한 문구를 그대로 베끼지 말고 사람이 기억하는 대로 바꿔 묻는다. (4) 대화 기록에 답이 실제로 있어야 한다. (5) 서로 다른 내용을 묻는다. 세션 제목만 되묻는 질문은 쓰지 않는다.\n" +
  "각 질문마다 답의 근거가 되는 대화 기록 속 원문 구절(20~60자, 한 글자도 바꾸지 말고 그대로 복사)을 evidence 로 붙인다.\n" +
  '출력은 JSON 배열만: [{"q":"...","evidence":"..."}, ...] 코드블록, 설명 없이.';

export function parseJsonArray(text: string): { q: string; evidence: string }[] | null {
  try {
    const parsed = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x?.q === "string").map((x) => ({ q: x.q, evidence: String(x.evidence ?? "") })) : null;
  } catch {
    // Not JSON: the caller retries once and then records the parse failure.
    return null;
  }
}

export async function runQuestions(env: Env): Promise<void> {
  const sample = env.store.read<SampleSession[]>("sample.json", []);
  if (sample.length === 0) throw new Error("no sample.json: run the sample stage first");
  const timeout = intFlag(env.args, "timeout", 900);
  const out = env.store.read<QuestionSet[]>("questions.json", []);
  const jobs = sample.flatMap((s) => env.models.filter((m) => !out.some((o) => o.sid === s.id && o.qgen === m.label)).map((m) => ({ s, m })));
  console.log(`questions: ${jobs.length} calls to do`);
  await pool(jobs, env.maxParallel, async ({ s, m }) => {
    let items: QuestionSet["items"] | null = null;
    let err = "";
    for (let attempt = 0; attempt < 2 && !items; attempt++) {
      const r = await chat(env, m.id, SYSTEM, `=== 대화 기록 ===\n${s.transcript}`, timeout);
      items = r.ok ? parseJsonArray(r.content) : null;
      err = r.ok ? "parse" : r.err;
    }
    out.push({ sid: s.id, qgen: m.label, items: items ?? [], err: items ? "" : err });
    env.store.write("questions.json", out);
    console.log(`${s.id.slice(0, 8)} ${m.label} ${items?.length ?? err}`);
  });
}
