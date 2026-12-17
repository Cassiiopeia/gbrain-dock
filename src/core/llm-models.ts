// Model lists of the language-model providers, read live with the key the user typed (or the stored one) through
// the configured proxy and TLS settings. OpenAI is the first-class case: chat-capable ids only, newest first, with a
// suggested default. Anthropic and Gemini use their public list endpoints; without a key the example model is offered.

import { loadConfig } from "./config.ts";
import type { Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { errorMessage } from "./errors.ts";
import { m } from "./i18n.ts";
import { effectiveBaseUrl, isProvider, PROVIDERS, type LlmProvider } from "./llm.ts";
import { netFetch, type NetFetch } from "./network.ts";
import { getSecret } from "./secrets.ts";

export interface ModelList {
  models: string[];
  suggested: string | null;
  /** live: read from the provider; example: the provider's example model (no key to ask with). */
  source: "live" | "example";
}

export interface ModelListDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Ids that are not chat models: embeddings, speech, images, moderation, realtime and similar. */
const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|realtime|audio|image|transcribe|davinci|babbage|computer-use|sora|search-preview/i;

/** Current small chat models in the order a new user should be offered them. */
const PREFERRED = ["gpt-4.1-mini", "gpt-5-mini", "gpt-4o-mini", "gpt-4.1", "gpt-4o"];

const SNAPSHOT_SUFFIX = /-(\d{4}-\d{2}-\d{2}|\d{4})$/;

/** Chat-capable ids from an OpenAI-style /models answer: dated snapshots of a listed model are dropped; newest first. */
export function chatModelIds(body: unknown): string[] {
  const rows: { id?: unknown; created?: unknown }[] = Array.isArray((body as { data?: unknown })?.data) ? (body as { data: { id?: unknown; created?: unknown }[] }).data : [];
  const items = rows.filter((row) => typeof row?.id === "string" && !NOT_CHAT.test(row.id as string)).map((row) => ({ id: row.id as string, created: typeof row.created === "number" ? row.created : 0 }));
  const known = new Set(items.map((item) => item.id));
  return items
    .filter((item) => !(SNAPSHOT_SUFFIX.test(item.id) && known.has(item.id.replace(SNAPSHOT_SUFFIX, ""))))
    .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
    .map((item) => item.id);
}

/** The model to preselect: the first preferred one the list has, else the first entry. */
export function suggestModel(ids: string[]): string | null {
  return PREFERRED.find((id) => ids.includes(id)) ?? ids[0] ?? null;
}

async function getJson(fetchImpl: NetFetch, url: string, headers: Record<string, string>, timeoutMs: number): Promise<unknown> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(url, { headers, signal: ac.signal });
  } catch (e) {
    // An abort is our timeout; anything else (DNS, refused, TLS, proxy) is reported as unreachable.
    const origin = new URL(url).origin;
    if (ac.signal.aborted) throw new DockError("llm_timeout", m("llm-models.01", { origin }), m("llm-models.hintNetwork"));
    throw new DockError("llm_unreachable", m("llm-models.02", { origin, reason: errorMessage(e) }), m("llm-models.hintNetwork"));
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401 || response.status === 403) throw new DockError("llm_unauthorized", m("llm-models.03"), m("llm-models.hintKey"));
  if (response.status === 407) throw new DockError("llm_proxy_auth", m("llm-models.04"), m("llm-models.hintNetwork"));
  if (!response.ok) throw new DockError("llm_http_error", m("llm-models.05", { status: response.status, origin: new URL(url).origin }));
  try {
    return await response.json();
  } catch (e) {
    // A proxy login page or a cut body is not a model list.
    throw new DockError("llm_bad_answer", m("llm-models.06", { reason: errorMessage(e) }), m("llm-models.hintNetwork"));
  }
}

function geminiIds(body: unknown): string[] {
  const rows: { name?: unknown; supportedGenerationMethods?: unknown }[] = Array.isArray((body as { models?: unknown })?.models) ? (body as { models: [] }).models : [];
  return rows
    .filter((row) => typeof row?.name === "string" && Array.isArray(row.supportedGenerationMethods) && row.supportedGenerationMethods.includes("generateContent") && !NOT_CHAT.test(row.name as string))
    .map((row) => (row.name as string).replace(/^models\//, ""))
    .reverse();
}

function ollamaIds(body: unknown): string[] {
  const rows: { name?: unknown }[] = Array.isArray((body as { models?: unknown })?.models) ? (body as { models: [] }).models : [];
  return rows.filter((row) => typeof row?.name === "string" && !NOT_CHAT.test(row.name as string)).map((row) => row.name as string);
}

function anthropicIds(body: unknown): string[] {
  const rows: { id?: unknown }[] = Array.isArray((body as { data?: unknown })?.data) ? (body as { data: [] }).data : [];
  return rows.filter((row) => typeof row?.id === "string").map((row) => row.id as string);
}

export interface ModelListRequest {
  provider: LlmProvider;
  apiKey?: string;
  baseUrl?: string | null;
}

/** The model list of any provider that has a public list endpoint; others get their example model. Throws DockError with a plain code. */
export async function listModels(ctx: Ctx, request: ModelListRequest, deps: ModelListDeps = {}): Promise<ModelList> {
  if (!isProvider(request.provider)) throw new DockError("bad_request", m("engine-llm.01"));
  const info = PROVIDERS[request.provider];
  const config = loadConfig(ctx.stateDir);
  const typed = (request.apiKey ?? "").trim();
  const key = typed || (info.needsKey ? await getSecret(ctx, "api-key").catch(() => null) : null);
  const example: ModelList = { models: [info.exampleModel], suggested: info.exampleModel, source: "example" };
  // Ollama needs no key: the models already downloaded on that server.
  if (info.id === "ollama") {
    const url = ((request.baseUrl ?? "").trim() || config.ollama.url).replace(/\/+$/, "");
    const installed = ollamaIds(await getJson(netFetch(config, deps.fetch ?? fetch), `${url}/api/tags`, {}, deps.timeoutMs ?? 20000));
    if (!installed.length) throw new DockError("llm_no_models", m("llm-models.09"));
    return { models: installed, suggested: installed[0]!, source: "live" };
  }
  if (!info.needsKey || !["openai", "openai-compatible", "anthropic", "google", "google-compatible"].includes(info.id)) return example;
  if (!key) throw new DockError("llm_no_key", m("llm-models.07"), m("llm-models.hintKey"));
  const probe = structuredClone(config);
  probe.ai.provider = info.id;
  probe.ai.baseUrl = (request.baseUrl ?? "").trim();
  const base = effectiveBaseUrl(probe);
  if (!base) throw new DockError("bad_request", m("llm-models.08"));
  const http = netFetch(config, deps.fetch ?? fetch);
  const timeoutMs = deps.timeoutMs ?? 20000;
  let ids: string[];
  if (info.id === "anthropic") ids = anthropicIds(await getJson(http, `${base.replace(/\/v1$/, "")}/v1/models?limit=100`, { "x-api-key": key, "anthropic-version": "2023-06-01" }, timeoutMs));
  else if (info.gbrainPrefix === "google") ids = geminiIds(await getJson(http, `${base}/models?pageSize=200`, { "x-goog-api-key": key }, timeoutMs));
  else ids = chatModelIds(await getJson(http, `${base}/models`, { Authorization: `Bearer ${key}` }, timeoutMs));
  if (!ids.length) throw new DockError("llm_no_models", m("llm-models.09"));
  return { models: ids, suggested: suggestModel(ids), source: "live" };
}
