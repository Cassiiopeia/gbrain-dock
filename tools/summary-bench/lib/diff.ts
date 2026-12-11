// Compares two metrics documents and words the regressions and improvements (no colors; plain sentences).

import type { Metrics } from "./metrics.ts";

const f = (x: number, d = 2) => x.toFixed(d);

export function diffMetrics(prev: Metrics, cur: Metrics): { regressions: string[]; improvements: string[]; notes: string[] } {
  const regressions: string[] = [];
  const improvements: string[] = [];
  const notes: string[] = [];
  const judge = (better: boolean, text: string) => (better ? improvements : regressions).push(text);

  for (const model of Object.keys(cur.speed)) {
    const old = prev.speed[model];
    const now = cur.speed[model]!;
    const was = prev.backends[model]?.join(", ");
    const is = cur.backends[model]?.join(", ");
    if (was !== undefined && was !== is) notes.push(`${model}: 백엔드 모델 ${was} -> ${is} 로 바뀜. 속도와 품질 수치는 다른 모델의 것으로 읽어야 한다.`);
    if (!old) continue;
    if (now.p50 > old.p50 * 1.3 && now.p50 - old.p50 > 5) regressions.push(`${model}: 응답 시간 p50 ${f(old.p50, 0)}s -> ${f(now.p50, 0)}s 로 느려짐.`);
    else if (now.p50 < old.p50 * 0.7 && old.p50 - now.p50 > 5) improvements.push(`${model}: 응답 시간 p50 ${f(old.p50, 0)}s -> ${f(now.p50, 0)}s 로 빨라짐.`);
    const rateOld = old.failures / Math.max(1, old.calls);
    const rateNow = now.failures / Math.max(1, now.calls);
    if (rateNow > rateOld + 0.05) regressions.push(`${model}: 실패율 ${f(rateOld * 100, 0)}% -> ${f(rateNow * 100, 0)}% 로 늘어남.`);
    if (rateNow < rateOld - 0.05) improvements.push(`${model}: 실패율 ${f(rateOld * 100, 0)}% -> ${f(rateNow * 100, 0)}% 로 줄어듦.`);
    if (now.chineseMix > old.chineseMix + 0.03) regressions.push(`${model}: 중국어 섞임 ${f(old.chineseMix * 100, 0)}% -> ${f(now.chineseMix * 100, 0)}% 로 늘어남.`);
    if (now.compliance < old.compliance - 0.05) regressions.push(`${model}: 제목 형식 준수율 ${f(old.compliance * 100, 0)}% -> ${f(now.compliance * 100, 0)}% 로 떨어짐.`);
  }

  for (const [key, now] of Object.entries(cur.retrieval)) {
    const old = prev.retrieval[key];
    if (!old || !key.endsWith("|dense") || /\|B\|/.test(key)) continue;
    const [model, prompt, corpus] = key.split("|");
    if (now.mrr < old.mrr - 0.05) regressions.push(`${model} x ${prompt} (${corpus}): 검색 MRR ${f(old.mrr, 3)} -> ${f(now.mrr, 3)} 로 떨어짐.`);
    else if (now.mrr > old.mrr + 0.05) improvements.push(`${model} x ${prompt} (${corpus}): 검색 MRR ${f(old.mrr, 3)} -> ${f(now.mrr, 3)} 로 오름.`);
  }

  for (const [key, judges] of Object.entries(cur.faithfulness)) {
    for (const [judgeName, now] of Object.entries(judges)) {
      const old = prev.faithfulness[key]?.[judgeName];
      if (!old) continue;
      const [model, prompt] = key.split("|");
      if (now.flaggedPerSummary > old.flaggedPerSummary + 0.7) regressions.push(`${model} x ${prompt} (검수 ${judgeName}): 요약당 문제 주장 ${f(old.flaggedPerSummary, 1)} -> ${f(now.flaggedPerSummary, 1)} 로 늘어남.`);
      else if (now.flaggedPerSummary < old.flaggedPerSummary - 0.7) improvements.push(`${model} x ${prompt} (검수 ${judgeName}): 요약당 문제 주장 ${f(old.flaggedPerSummary, 1)} -> ${f(now.flaggedPerSummary, 1)} 로 줄어듦.`);
    }
  }

  for (const [model, levels] of Object.entries(cur.throughput)) {
    for (const lv of levels) {
      const old = prev.throughput[model]?.find((x) => x.step === lv.step && x.parallel === lv.parallel);
      if (!old) continue;
      if (lv.okPerMin < old.okPerMin * 0.75) regressions.push(`${model} 병렬 ${lv.parallel}: 분당 성공 ${f(old.okPerMin)} -> ${f(lv.okPerMin)} 로 줄어듦.`);
      if (lv.timeouts > old.timeouts + 1) regressions.push(`${model} 병렬 ${lv.parallel}: 시간 초과 ${old.timeouts} -> ${lv.timeouts} 건으로 늘어남.`);
    }
  }
  return { regressions, improvements, notes };
}
