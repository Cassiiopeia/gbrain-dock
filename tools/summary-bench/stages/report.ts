// report: one markdown file from the stage results of a run, plus a plain-words diff against the previous run folder.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "../lib/env.ts";
import { previousRun, resultsRoot } from "../lib/env.ts";
import { diffMetrics } from "../lib/diff.ts";
import { computeMetrics, type Metrics } from "../lib/metrics.ts";
import type { RetrievalRow } from "./retrieval.ts";

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-");
const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

/** Paired bootstrap of the MRR difference between a prompt and the baseline over the same questions. */
function mrrDelta(a: number[], base: number[], seed = 11): [number, number, number] {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const d = a.map((r, i) => 1 / r - 1 / base[i]!);
  const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
  const boots = Array.from({ length: 2000 }, () => mean(d.map(() => d[Math.floor(rand() * d.length)]!))).sort((x, y) => x - y);
  return [mean(d), boots[50]!, boots[1949]!];
}

export async function runReport(env: Env): Promise<void> {
  const m = computeMetrics(env.runName, env.store, env.prompts);
  env.store.write("metrics.json", m);
  const prompts = env.prompts.map((p) => p.name);
  const models = Object.keys(m.speed);
  const out: string[] = [`# 요약 벤치마크 ${env.runName}`, "", `세션 ${m.sessions}건, 프롬프트 ${prompts.join(", ")}, 모델 ${models.map((x) => `${x} (${m.backends[x]?.join(", ") || "백엔드 이름 없음"})`).join(", ")}`, ""];

  const prev = previousRun(env.runName);
  if (prev) {
    const d = diffMetrics(JSON.parse(readFileSync(join(resultsRoot(), prev, "metrics.json"), "utf8")) as Metrics, m);
    out.push(`## 이전 실행(${prev})과 비교`, "");
    for (const t of d.notes) out.push(`- 참고: ${t}`);
    for (const t of d.regressions) out.push(`- 회귀: ${t}`);
    for (const t of d.improvements) out.push(`- 개선: ${t}`);
    if (!d.notes.length && !d.regressions.length && !d.improvements.length) out.push("- 눈에 띄는 변화 없음.");
    out.push("");
  } else out.push("## 이전 실행과 비교", "", "- 비교할 이전 결과 폴더가 없다.", "");

  out.push("## 속도와 실패 (한 번에 한 건 호출, 첫 시도 기준)", "", table(["모델", "호출", "실패", "시간 초과", "p50 초", "p95 초", "출력 토큰", "그중 추론", "제목 준수", "중국어 섞임"],
    models.map((x) => { const s = m.speed[x]!; return [x, s.calls, s.failures, s.timeouts, num(s.p50, 0), num(s.p95, 0), num(s.outTokens, 0), num(s.reasoningTokens, 0), pct(s.compliance), pct(s.chineseMix)]; })), "");

  out.push("## 형식별 출력", "", table(["모델", "프롬프트", "건수", "글자 수", "맨 위 블록 글자", "맨 위 블록 고유명", "제목 준수", "실패"],
    Object.entries(m.byPrompt).map(([k, v]) => { const [model, prompt] = k.split("|"); return [model!, prompt!, v.n, num(v.chars, 0), num(v.leadChars, 0), num(v.leadEntities), pct(v.compliance), v.failures]; })), "");

  if (Object.keys(m.throughput).length) {
    out.push("## 병렬 처리량 (시간 초과는 실패로 센다)", "", table(["모델", "병렬", "순서", "총 초", "분당 성공", "p50 초", "p95 초", "실패", "시간 초과"],
      Object.entries(m.throughput).flatMap(([model, ls]) => ls.map((l) => [model, l.parallel, l.step + 1, num(l.wallS, 0), num(l.okPerMin, 2), num(l.p50, 0), num(l.p95, 0), l.failures, l.timeouts]))), "");
  }

  const judges = [...new Set(Object.values(m.faithfulness).flatMap((j) => Object.keys(j)))];
  if (judges.length) {
    out.push("## 사실성 (검수 모델이 찾은 문제 주장, 요약당 평균)", "", table(["요약 모델", "프롬프트", ...judges.flatMap((j) => [`검수 ${j}: 요약당`, `${j}: 주장당`, `${j}: 맨 위 블록 0-3`])],
      Object.entries(m.faithfulness).map(([k, j]) => { const [model, prompt] = k.split("|"); return [model!, prompt!, ...judges.flatMap((x) => j[x] ? [num(j[x]!.flaggedPerSummary), pct(j[x]!.flaggedPerClaim), num(j[x]!.lead)] : ["-", "-", "-"])]; })), "", "검수는 모델이 한 판정이므로 사람이 일부를 원문과 대조해야 한다.", "");
  }

  const retr = env.store.read<{ rows: RetrievalRow[]; questions: unknown[]; embeddingModel: string }>("retrieval.json", { rows: [], questions: [], embeddingModel: "" });
  if (retr.rows.length) {
    const corpora = [...new Set(retr.rows.map((r) => r.corpus))];
    out.push(`## 검색 (질문 ${retr.questions.length}개, 임베딩 ${retr.embeddingModel}; dense = 의미 검색, lex = 키워드 BM25)`, "");
    for (const corpus of corpora) {
      out.push(`### 코퍼스 ${corpus}`, "", table(["모델", "프롬프트", "방식", "n", "hit@1", "hit@3", "MRR"],
        retr.rows.filter((r) => r.corpus === corpus).map((r) => { const x = m.retrieval[`${r.model}|${r.prompt}|${r.corpus}|${r.mode}`]!; return [r.model, r.prompt, r.mode, x.n, pct(x.hit1), pct(x.hit3), num(x.mrr, 3)]; })), "");
    }
    const base = env.args.flags.get("baseline") ?? prompts[0]!;
    const main = corpora.find((c) => c.startsWith("A") && c !== "Aall") ?? corpora[0]!;
    out.push(`### 기준 ${base} 대비 MRR 차이 (dense, 코퍼스 ${main}, 짝지은 부트스트랩 95% 구간; 0을 포함하면 유의하지 않다)`, "");
    const rows: (string | number)[][] = [];
    for (const model of models) for (const p of prompts) {
      const a = retr.rows.find((r) => r.model === model && r.prompt === p && r.corpus === main && r.mode === "dense");
      const b = retr.rows.find((r) => r.model === model && r.prompt === base && r.corpus === main && r.mode === "dense");
      if (!a || !b || p === base) continue;
      const [d, lo, hi] = mrrDelta(a.ranks, b.ranks);
      rows.push([model, p, num(d, 3), `[${num(lo, 3)}, ${num(hi, 3)}]`]);
    }
    out.push(table(["모델", "프롬프트", "MRR 차이", "95% 구간"], rows), "");
  }
  out.push(`결과 폴더: ${env.store.dir}`, "");
  const file = join(env.store.dir, "report.md");
  env.store.writeText("report.md", out.join("\n"));
  if (existsSync(file)) console.log(`report written: ${file}`);
}
