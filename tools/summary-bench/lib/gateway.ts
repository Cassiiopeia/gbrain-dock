// One chat completion against the configured OpenAI-compatible endpoint, plus a small async pool and statistics helpers.
// The API key stays in this module's memory; it is never logged or written.

export interface ChatResult {
  ok: boolean;
  status: number;
  ms: number;
  start: string;
  content: string;
  err: string;
  /** Backend model name the gateway reports in the response "model" field. */
  backend: string;
  completionTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
}

export interface Gateway {
  baseUrl: string;
  chat(model: string, system: string, user: string, timeoutSeconds: number): Promise<ChatResult>;
}

/** java.lang.String.trim(): strips code units <= U+0020, same as the production summarizer. */
function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

export function makeGateway(baseUrl: string, apiKey: string): Gateway {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    baseUrl,
    async chat(model, system, user, timeoutSeconds) {
      const t0 = Date.now();
      const out: ChatResult = { ok: false, status: 0, ms: 0, start: new Date(t0).toISOString(), content: "", err: "", backend: "", completionTokens: 0, reasoningTokens: 0, cachedTokens: 0 };
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutSeconds * 1000);
      try {
        // Same request shape as the production summarizer: system + user message, no sampling or reasoning options.
        const res = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
          signal: ac.signal,
        });
        out.status = res.status;
        const raw = await res.text();
        if (res.status >= 400) out.err = `HTTP ${res.status}: ${raw.slice(0, 160).split(apiKey).join("***")}`;
        else {
          const body = JSON.parse(raw);
          out.backend = String(body.model ?? "");
          out.completionTokens = body.usage?.completion_tokens ?? 0;
          out.reasoningTokens = body.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
          out.cachedTokens = body.usage?.prompt_tokens_details?.cached_tokens ?? 0;
          const content = body.choices?.[0]?.message?.content;
          out.content = typeof content === "string" ? javaTrim(content) : "";
          out.ok = out.content !== "";
          if (!out.ok) out.err = "empty";
        }
      } catch (e) {
        // An abort is our own timeout; anything else is a connection or JSON failure recorded as the call's error.
        out.err = ac.signal.aborted ? `timeout ${timeoutSeconds}s` : String(e).slice(0, 160);
      } finally {
        clearTimeout(timer);
      }
      out.ms = Date.now() - t0;
      return out;
    },
  };
}

/** Runs the jobs with at most `limit` in flight; results keep the job order. */
export async function pool<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!, i);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1) + 0.5))]!;
}

export const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN);

/** CJK ideographs (Chinese mixing into a Korean text). */
export function hanCount(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
}
