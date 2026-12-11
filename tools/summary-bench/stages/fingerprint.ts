// fingerprint: one fixed short Korean prompt per model; records the backend model name the gateway reports, latency and Han letters.
// Compares with the previous fingerprint so a silently swapped backend is visible. Cheap enough to run daily.

import { join } from "node:path";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { chat } from "../lib/call.ts";
import type { Env } from "../lib/env.ts";
import { resultsRoot } from "../lib/env.ts";
import { hanCount } from "../lib/gateway.ts";

const SYSTEM = "너는 한국어로만 짧게 답하는 도우미다. 한자와 중국어는 쓰지 않는다.";
const USER = "서버 디스크가 가득 찼을 때 먼저 확인할 것 세 가지를 한 줄씩 알려줘.";

export interface Fingerprint {
  model: string;
  label: string;
  backend: string;
  ms: number;
  han: number;
  ok: boolean;
  err: string;
}

export async function runFingerprint(env: Env): Promise<void> {
  const file = join(resultsRoot(), "fingerprint.json");
  const history = join(resultsRoot(), "fingerprint-history.jsonl");
  const previous: { at: string; models: Fingerprint[] } | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  const models: Fingerprint[] = [];
  for (const m of env.models) {
    const r = await chat(env, m.id, SYSTEM, USER, 120);
    models.push({ model: m.id, label: m.label, backend: r.backend, ms: r.ms, han: hanCount(r.content), ok: r.ok, err: r.err });
  }
  const now = { at: new Date().toISOString(), models };
  let changed = 0;
  for (const f of models) {
    const old = previous?.models.find((x) => x.model === f.model);
    const line = `${f.label}: ${f.ok ? f.backend || "(no backend name reported)" : `FAILED ${f.err}`}  ${Math.round(f.ms / 100) / 10}s  han=${f.han}`;
    if (old?.ok && f.ok && old.backend !== f.backend) {
      changed++;
      console.log(`${f.label}: ${old.backend} -> ${f.backend} changed, rerun the benchmark  (${Math.round(f.ms / 100) / 10}s, han=${f.han})`);
    } else console.log(line + (old ? "  (same as before)" : "  (first fingerprint)"));
  }
  writeFileSync(file, JSON.stringify(now, null, 2));
  appendFileSync(history, JSON.stringify(now) + "\n");
  console.log(changed ? `${changed} model(s) changed since ${previous!.at}` : previous ? `no backend change since ${previous.at}` : "no previous fingerprint to compare");
}
