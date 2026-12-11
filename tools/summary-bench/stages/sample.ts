// sample: stratified, seeded pick of real sessions (read only), stored with their transcripts so later stages never touch the live folders.

import { intFlag } from "../lib/args.ts";
import type { Env } from "../lib/env.ts";
import { contentRoot, localDate, readSessions } from "../../../src/maintenance/worklog.ts";

export interface SampleSession {
  id: string;
  title: string;
  cwd: string;
  tool: string;
  bin: string;
  transcript: string;
}

/** Length classes and their share of the sample; "over" exceeds the 60000-char summarizer cut so truncation is exercised. */
const BINS: { name: string; lo: number; hi: number; weight: number }[] = [
  { name: "mid", lo: 3000, hi: 10000, weight: 3 },
  { name: "long", lo: 10000, hi: 30000, weight: 3 },
  { name: "short", lo: 800, hi: 3000, weight: 2 },
  { name: "over", lo: 60000, hi: Infinity, weight: 2 },
  { name: "xl", lo: 30000, hi: 60000, weight: 2 },
];

function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Largest-remainder split of n over the bins (ties keep the BINS order). */
function quotas(n: number): number[] {
  const total = BINS.reduce((a, b) => a + b.weight, 0);
  const exact = BINS.map((b) => (n * b.weight) / total);
  const q = exact.map(Math.floor);
  let left = n - q.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) if (left-- > 0) q[i]!++;
  return q;
}

export async function runSample(env: Env): Promise<void> {
  if (env.store.has("sample.json") && !env.args.flags.has("force")) {
    console.log(`sample.json exists (${env.store.read<SampleSession[]>("sample.json", []).length} sessions); --force to redraw`);
    return;
  }
  const n = intFlag(env.args, "n", 12);
  const seed = intFlag(env.args, "seed", 20261210);
  const today = localDate(new Date());
  const rand = rng(seed);
  const pool = readSessions(contentRoot(env.ctx), today).filter((s) => s.lastDate !== today);
  const toolOf = (s: { slugs: string[] }) => s.slugs[0]?.split("/")[1] ?? "unknown";
  const used = new Map<string, number>();
  const picked: SampleSession[] = [];
  const q = quotas(n);
  BINS.forEach((bin, bi) => {
    const candidates = pool
      .filter((s) => s.transcript.length >= bin.lo && s.transcript.length < bin.hi && !picked.some((p) => p.id === s.id))
      .map((s) => ({ s, r: rand() }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.s);
    // Stable sort keeps the seeded order inside a tool, and spreads the sample over the coding tools.
    candidates.sort((a, b) => (used.get(toolOf(a)) ?? 0) - (used.get(toolOf(b)) ?? 0));
    for (const s of candidates.slice(0, q[bi])) {
      used.set(toolOf(s), (used.get(toolOf(s)) ?? 0) + 1);
      picked.push({ id: s.id, title: s.title, cwd: s.cwd, tool: toolOf(s), bin: bin.name, transcript: s.transcript });
    }
  });
  env.store.write("sample.json", picked);
  console.log(`sampled ${picked.length}/${n} sessions (seed ${seed}) from ${pool.length}`);
  for (const p of picked) console.log(`  ${p.bin.padEnd(5)} ${p.tool.padEnd(5)} ${String(p.transcript.length).padStart(7)} ${p.id.slice(0, 13)} ${p.title.slice(0, 50)}`);
}
