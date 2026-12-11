// Retrieval pieces: gbrain-like chunking, Ollama embeddings (cached), cosine ranking and BM25 over chunks, page-level rank of a target.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resultsRoot } from "./env.ts";

/** Split by "## " sections; a section over `max` chars is packed line by line (about what gbrain's chunker does). */
export function chunkPage(text: string, max = 800): string[] {
  const out: string[] = [];
  for (const sec of text.split(/\n(?=## )/)) {
    if (sec.length <= max) {
      if (sec.trim()) out.push(sec.trim());
      continue;
    }
    let cur = "";
    for (const line of sec.split("\n")) {
      if (cur && cur.length + line.length + 1 > max) {
        out.push(cur.trim());
        cur = "";
      }
      if (line.length > max) {
        for (let i = 0; i < line.length; i += max) out.push(line.slice(i, i + max));
        continue;
      }
      cur += `${line}\n`;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

/** Words plus character bigrams of Hangul words, so Korean particles do not hide a match. */
export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) {
    if (!w) continue;
    out.push(w);
    if (/[\u3131-\ud79d]/.test(w) && w.length > 1) for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

export function bm25(chunks: string[]): (query: string) => number[] {
  const docs = chunks.map((c) => {
    const tf = new Map<string, number>();
    const tk = tokens(c);
    for (const t of tk) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { tf, len: tk.length };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = docs.reduce((a, d) => a + d.len, 0) / docs.length;
  return (query) => {
    const terms = [...new Set(tokens(query))];
    return docs.map((d) => {
      let score = 0;
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        const n = df.get(t)!;
        score += (Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.len) / avg));
      }
      return score;
    });
  };
}

export class Embedder {
  private cache: Record<string, number[]>;
  private file = join(resultsRoot(), "embcache.json");
  constructor(private url: string, private model: string) {
    this.cache = existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {};
  }

  private key(text: string): string {
    return createHash("sha1").update(`${this.model}\n${text}`).digest("hex");
  }

  /** Unit-length vectors, in input order. */
  async embed(texts: string[]): Promise<number[][]> {
    const need = [...new Set(texts.filter((t) => !this.cache[this.key(t)]))];
    for (let i = 0; i < need.length; i += 16) {
      const batch = need.slice(i, i + 16);
      const res = await fetch(`${this.url.replace(/\/+$/, "")}/api/embed`, { method: "POST", body: JSON.stringify({ model: this.model, input: batch }) });
      const body = (await res.json()) as { embeddings?: number[][] };
      if (!body.embeddings) throw new Error(`embedding failed: HTTP ${res.status}`);
      batch.forEach((t, k) => {
        const v = body.embeddings![k]!;
        const n = Math.hypot(...v);
        this.cache[this.key(t)] = v.map((x) => x / n);
      });
    }
    if (need.length) {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.cache));
      renameSync(`${this.file}.tmp`, this.file);
    }
    return texts.map((t) => this.cache[this.key(t)]!);
  }
}

export const dot = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i]!, 0);

/** Page rank of the target (1 = best); ties share the average rank. */
export function rankOf(pageScores: number[], target: number): number {
  const mine = pageScores[target]!;
  const greater = pageScores.filter((s) => s > mine).length;
  const equal = pageScores.filter((s) => s === mine).length;
  return 1 + greater + (equal - 1) / 2;
}
