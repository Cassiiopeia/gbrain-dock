// The language model the user picked at onboarding: one provider, one model, one key (or none). It is used for
// session summaries here and, through gbrain's provider recipes, for gbrain's chat_model and expansion_model.
// Embeddings are configured apart from this (config.ollama / config.embedding).

import { effortToSend, isEffortRejection, rememberRefusedEffort } from "./llm-effort.ts";
import { noteAiStatus } from "./ai-key-health.ts";
import { loadConfig, type AppConfig } from "./config.ts";
import type { Ctx } from "./context.ts";
import { hasSecret } from "./secrets.ts";
import { errorMessage } from "./errors.ts";
import { SaidError, saidMessage } from "./said.ts";
import type { NetFetch } from "./network.ts";

export type LlmProvider = "openai" | "anthropic" | "google" | "claude-cli" | "openai-compatible" | "google-compatible" | "ollama";

export interface ProviderInfo {
  id: LlmProvider;
  label: string;
  /** commercial: the main choices; custom: company-internal LLMs and private gateways; local: Ollama. */
  group: "commercial" | "custom" | "local";
  /** Prefix gbrain's model strings use for this provider ("openai:gpt-4o-mini"). */
  gbrainPrefix: string;
  /** Environment variable gbrain reads the key from; null when no key is used. */
  keyEnv: string | null;
  needsKey: boolean;
  /** Base URL used when the user leaves it empty; null when the provider has none or the user must give one. */
  defaultBaseUrl: string | null;
  /** The user must give a base URL (custom endpoints). */
  needsBaseUrl: boolean;
  /** Suggested model shown in the form. */
  exampleModel: string;
  /** gbrain file-plane key for the base URL; null when gbrain takes it another way (or not at all). */
  baseUrlKey: string | null;
}

export const PROVIDERS: Record<LlmProvider, ProviderInfo> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    group: "commercial",
    gbrainPrefix: "openai",
    keyEnv: "OPENAI_API_KEY",
    needsKey: true,
    defaultBaseUrl: "https://api.openai.com/v1",
    needsBaseUrl: false,
    exampleModel: "gpt-4o-mini",
    baseUrlKey: "provider_base_urls.openai",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude API)",
    group: "commercial",
    gbrainPrefix: "anthropic",
    keyEnv: "ANTHROPIC_API_KEY",
    needsKey: true,
    defaultBaseUrl: "https://api.anthropic.com",
    needsBaseUrl: false,
    exampleModel: "claude-haiku-5-5",
    baseUrlKey: "provider_base_urls.anthropic",
  },
  google: {
    id: "google",
    label: "Google Gemini",
    group: "commercial",
    gbrainPrefix: "google",
    keyEnv: "GOOGLE_GENERATIVE_AI_API_KEY",
    needsKey: true,
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    needsBaseUrl: false,
    exampleModel: "gemini-2.5-flash",
    baseUrlKey: "provider_base_urls.google",
  },
  "claude-cli": {
    id: "claude-cli",
    label: "Claude Code CLI (claude -p, no key)",
    group: "commercial",
    gbrainPrefix: "claude-cli",
    keyEnv: null,
    needsKey: false,
    defaultBaseUrl: null,
    needsBaseUrl: false,
    exampleModel: "claude-haiku-5-5",
    baseUrlKey: null,
  },
  "openai-compatible": {
    id: "openai-compatible",
    label: "Custom OpenAI-compatible endpoint",
    group: "custom",
    gbrainPrefix: "openai",
    keyEnv: "OPENAI_API_KEY",
    needsKey: true,
    defaultBaseUrl: null,
    needsBaseUrl: true,
    exampleModel: "my-model",
    baseUrlKey: "provider_base_urls.openai",
  },
  "google-compatible": {
    id: "google-compatible",
    label: "Custom Google-compatible endpoint (generateContent)",
    group: "custom",
    gbrainPrefix: "google",
    keyEnv: "GOOGLE_GENERATIVE_AI_API_KEY",
    needsKey: true,
    defaultBaseUrl: null,
    needsBaseUrl: true,
    exampleModel: "gemini-2.5-flash",
    baseUrlKey: "provider_base_urls.google",
  },
  ollama: {
    id: "ollama",
    label: "Ollama (local LLM)",
    group: "local",
    gbrainPrefix: "ollama",
    keyEnv: null,
    needsKey: false,
    defaultBaseUrl: null,
    needsBaseUrl: false,
    exampleModel: "qwen2.5:7b",
    baseUrlKey: null,
  },
};

export function isProvider(value: unknown): value is LlmProvider {
  return typeof value === "string" && value in PROVIDERS;
}

export interface LlmChoice {
  provider: LlmProvider;
  /** Empty or null: the provider default. Ollama: moves config.ollama.url, which embeddings use too. */
  baseUrl?: string | null;
  model: string;
  /** claude executable for claude-cli; null looks for claude on PATH. */
  claudeBin?: string | null;
}

/** True once a provider and a model are chosen (the key, if any, is checked separately). */
export function llmChosen(config: AppConfig): boolean {
  return isProvider(config.ai.provider) && config.ai.model.trim() !== "";
}

export function providerNeedsKey(config: AppConfig): boolean {
  return isProvider(config.ai.provider) && PROVIDERS[config.ai.provider].needsKey;
}

/** The base URL requests go to: the configured one, else the provider default (Ollama: config.ollama.url). */
export function effectiveBaseUrl(config: AppConfig): string | null {
  const provider = config.ai.provider;
  if (!isProvider(provider)) return null;
  const configured = (config.ai.baseUrl ?? "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (provider === "ollama") return config.ollama.url.replace(/\/+$/, "");
  return PROVIDERS[provider].defaultBaseUrl;
}

/** gbrain's model string, "<prefix>:<model>", or null before a provider is chosen. */
export function gbrainModel(config: AppConfig): string | null {
  if (!llmChosen(config)) return null;
  const model = config.ai.model.trim();
  const prefix = PROVIDERS[config.ai.provider as LlmProvider].gbrainPrefix;
  return model.startsWith(`${prefix}:`) ? model : `${prefix}:${model}`;
}

/** Writes the choice into config.ai (chatModel and expansionModel follow it). Returns the same object. */
export function applyLlmChoice(config: AppConfig, choice: LlmChoice): AppConfig {
  if (!isProvider(choice.provider)) throw new Error(`unknown LLM provider: ${String(choice.provider)}`);
  const model = choice.model.trim();
  if (!model) throw new SaidError("a model name is required", "shown.llm.modelRequired");
  const baseUrl = (choice.baseUrl ?? "").trim();
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) throw new SaidError(`base URL must start with http:// or https://: ${baseUrl}`, "shown.llm.baseUrlScheme", { url: baseUrl });
  if (PROVIDERS[choice.provider].needsBaseUrl && !baseUrl) throw new SaidError(`${PROVIDERS[choice.provider].label} needs a base URL`, "shown.llm.baseUrlRequired");
  config.ai.provider = choice.provider;
  config.ai.model = model;
  // Ollama chat runs on the same Ollama as the embeddings: a URL given here moves that one (config.ollama.url).
  if (choice.provider === "ollama") {
    if (baseUrl) config.ollama.url = baseUrl.replace(/\/+$/, "");
    config.ai.baseUrl = "";
  } else config.ai.baseUrl = baseUrl.replace(/\/+$/, "");
  if (choice.claudeBin !== undefined) config.ai.claudeBin = choice.claudeBin || null;
  const full = gbrainModel(config)!;
  config.ai.chatModel = full;
  config.ai.expansionModel = full;
  return config;
}

/** The gbrain file-plane AI keys for the chosen provider (chat, expansion and the base URL override). */
export function gbrainLlmKeys(config: AppConfig): Record<string, string> {
  const model = gbrainModel(config);
  if (!model) return {};
  const keys: Record<string, string> = { chat_model: model, expansion_model: model };
  const info = PROVIDERS[config.ai.provider as LlmProvider];
  const configured = (config.ai.baseUrl ?? "").trim();
  if (info.baseUrlKey && configured) keys[info.baseUrlKey] = configured;
  return keys;
}

/** Environment for gbrain: the key under the provider's variable and the claude binary (Ollama's URL is set by gbrainEnv). */
export function gbrainLlmEnv(config: AppConfig, key: string | null): Record<string, string> {
  const env: Record<string, string> = {};
  if (!isProvider(config.ai.provider)) return env;
  const info = PROVIDERS[config.ai.provider];
  if (info.keyEnv && key) env[info.keyEnv] = key;
  if (config.ai.provider === "claude-cli" && config.ai.claudeBin) env.GBRAIN_CLAUDE_CLI_BIN = config.ai.claudeBin;
  return env;
}

export interface CompletionDeps {
  fetch: NetFetch;
  /** Runs claude for provider claude-cli: prompt on stdin, raw stdout back. */
  runClaude?: (prompt: string, opts: { model: string; claudeBin: string | null; timeoutMs: number }) => Promise<string>;
}

export interface CompletionRequest {
  prompt: string;
  /** Upper bound of generated tokens (providers that need one). */
  maxTokens?: number;
  timeoutMs: number;
  /** Reasoning effort wanted; sent only to models listed in llm-effort.ts. */
  effort?: string;
}

async function postJson(fetchImpl: NetFetch, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<any> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let status: number;
  let raw: string;
  try {
    const response = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ac.signal });
    status = response.status;
    noteAiStatus(status);
    raw = await response.text();
  } catch (e) {
    // An abort is our timeout; anything else (DNS, refused, TLS) is shown as it came.
    if (ac.signal.aborted) throw new SaidError(`no answer within ${Math.round(timeoutMs / 1000)} s from ${new URL(url).origin}`, "shown.llm.noAnswer", { seconds: Math.round(timeoutMs / 1000), origin: new URL(url).origin });
    throw new SaidError(`cannot reach ${new URL(url).origin}: ${errorMessage(e)}`, "shown.llm.cannotReach", { origin: new URL(url).origin, error: errorMessage(e) });
  } finally {
    clearTimeout(timer);
  }
  if (status >= 400) throw new SaidError(`HTTP ${status} from ${new URL(url).origin}: ${raw.slice(0, 300)}`, "shown.llm.httpError", { status, origin: new URL(url).origin, body: raw.slice(0, 300) });
  try {
    return JSON.parse(raw);
  } catch (e) {
    // A proxy page or a cut body: say so instead of returning an empty answer.
    throw new SaidError(`the answer is not JSON (${errorMessage(e)}): ${raw.slice(0, 200)}`, "shown.llm.notJson", { error: errorMessage(e), body: raw.slice(0, 200) });
  }
}

function textOrThrow(text: unknown, provider: string): string {
  const value = typeof text === "string" ? text.trim() : "";
  if (!value) throw new SaidError(`${provider} returned an empty answer`, "shown.llm.emptyAnswer");
  return value;
}

/** One prompt, one answer, through the chosen provider. Throws with a readable message on any failure. */
export async function complete(config: AppConfig, key: string | null, request: CompletionRequest, deps: CompletionDeps): Promise<string> {
  const provider = config.ai.provider;
  if (!isProvider(provider)) throw new SaidError("no LLM provider is chosen yet (onboarding or Settings)", "shown.llm.noProvider");
  const info = PROVIDERS[provider];
  if (info.needsKey && !key) throw new SaidError(`${info.label}: no API key is stored`, "shown.llm.noKey");
  const base = effectiveBaseUrl(config);
  const model = config.ai.model.trim();
  const maxTokens = request.maxTokens ?? 2048;
  switch (provider) {
    case "openai":
    case "openai-compatible": {
      const send = (effort: string | null) => postJson(deps.fetch, `${base}/chat/completions`, { Authorization: `Bearer ${key}` }, { model, max_tokens: maxTokens, messages: [{ role: "user", content: request.prompt }], ...(effort ? { reasoning_effort: effort } : {}) }, request.timeoutMs);
      const effort = effortToSend(model, request.effort);
      let body: any;
      try {
        body = await send(effort);
      } catch (e) {
        // A gateway that rejects the effort level still answers without it; the pair is remembered only when that works
        if (!effort || !isEffortRejection(errorMessage(e))) throw e;
        body = await send(null);
        rememberRefusedEffort(model, effort);
      }
      return textOrThrow(body?.choices?.[0]?.message?.content, info.label);
    }
    case "google":
    case "google-compatible": {
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
      const body = await postJson(deps.fetch, url, { "x-goog-api-key": key! }, { contents: [{ role: "user", parts: [{ text: request.prompt }] }], generationConfig: { maxOutputTokens: maxTokens } }, request.timeoutMs);
      const parts: unknown[] = body?.candidates?.[0]?.content?.parts ?? [];
      return textOrThrow(parts.map((part) => (part && typeof part === "object" ? String((part as { text?: unknown }).text ?? "") : "")).join(""), info.label);
    }
    case "anthropic": {
      const root = (base ?? "").replace(/\/v1$/, "");
      const body = await postJson(deps.fetch, `${root}/v1/messages`, { "x-api-key": key!, "anthropic-version": "2023-06-01" }, { model, max_tokens: maxTokens, messages: [{ role: "user", content: request.prompt }] }, request.timeoutMs);
      const blocks: unknown[] = body?.content ?? [];
      return textOrThrow(blocks.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join(""), info.label);
    }
    case "ollama": {
      const body = await postJson(deps.fetch, `${base}/api/chat`, {}, { model, stream: false, messages: [{ role: "user", content: request.prompt }], options: { num_predict: maxTokens } }, request.timeoutMs);
      return textOrThrow(body?.message?.content, info.label);
    }
    case "claude-cli": {
      if (!deps.runClaude) throw new Error("claude-cli is not available in this context");
      return textOrThrow(await deps.runClaude(request.prompt, { model, claudeBin: config.ai.claudeBin, timeoutMs: request.timeoutMs }), info.label);
    }
  }
}

export interface ConnectionTest {
  ok: boolean;
  provider: LlmProvider | null;
  model: string;
  baseUrl: string | null;
  /** The start of the model's answer, or the error. */
  detail: string;
  ms: number;
}

/** A short real request through the chosen provider: proves base URL, key and model together. */
export async function testConnection(config: AppConfig, key: string | null, deps: CompletionDeps, timeoutMs = 30000): Promise<ConnectionTest> {
  const started = Date.now();
  const provider = isProvider(config.ai.provider) ? config.ai.provider : null;
  const base = { provider, model: config.ai.model, baseUrl: effectiveBaseUrl(config) };
  try {
    const answer = await complete(config, key, { prompt: "Reply with the single word OK.", maxTokens: 16, timeoutMs }, deps);
    return { ok: true, ...base, detail: answer.slice(0, 80), ms: Date.now() - started };
  } catch (e) {
    // The message is what the user sees next to the provider form.
    return { ok: false, ...base, detail: saidMessage(e), ms: Date.now() - started };
  }
}

/**
 * True when the language model is set up: a provider and model chosen, and a key stored when the provider needs one.
 * Reads config.json fresh, so a choice saved by another part of the process counts at once.
 */
export function llmReady(ctx: Pick<Ctx, "stateDir">): boolean {
  const config = loadConfig(ctx.stateDir);
  if (!llmChosen(config)) return false;
  return !providerNeedsKey(config) || hasSecret(ctx as Ctx, "api-key");
}
