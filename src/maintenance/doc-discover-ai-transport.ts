// The request side of the AI steps: which model and key to use, one chat completion request with a time limit, and the
// way a gateway that refuses an optional field is asked again without it. Shared by the folder classification
// (doc-discover-ai) and the pattern proposal (doc-discover-merge-ai).

import { noteAiStatus } from "../core/ai-key-health.ts";
import type { DiscoverAiInfo } from "../core/contract-discover.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { effectiveBaseUrl } from "../core/llm.ts";
import { netFetch } from "../core/network.ts";
import { getSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";

/** Body field that turns the model's thinking off on gateways that support it (it cuts the time of ten folders to a third). */
const NO_THINKING = { chat_template_kwargs: { enable_thinking: false } };

/** A reason a request failed, shown to the user next to the rule result. */
export class AiFailure extends Error {
  constructor(message: string, readonly fatal = false) {
    super(message);
  }
}

export const emptyInfo = (status: DiscoverAiInfo["status"], reason: string | null): DiscoverAiInfo => ({ status, reason, model: null, endpoint: null, candidatesSent: 0, batches: 0, cached: 0, timeoutSeconds: 0, parallel: 0, batchList: [] });

export interface Transport {
  url: string;
  model: string;
  key: string;
  timeoutMs: number;
  fetch: FetchLike;
  signal: AbortSignal;
  /** The JSON schema the answer must follow (sent as response_format while the gateway accepts it). */
  schema: { name: string; body: object };
  /** What the request carries beyond the messages; the gateway refusing one drops it for all later requests. */
  useSchema: boolean;
  useNoThinking: boolean;
  generation: number;
}

export interface TransportDeps {
  fetch?: FetchLike;
  /** Test seam; default: the stored API key. */
  apiKey?: () => Promise<string | null>;
  signal: AbortSignal;
  timeoutMs?: number;
  noThinking?: boolean;
}

export type OpenedTransport = { ok: true; transport: Transport; modelName: string } | { ok: false; reason: string };

/** The transport for the configured chat model, or why there is none (not an OpenAI-compatible model, no API key). */
export async function openTransport(ctx: Ctx, deps: TransportDeps, settings: { timeoutMs: number; noThinking: boolean }, schema: Transport["schema"]): Promise<OpenedTransport> {
  const provider = ctx.config.ai.provider;
  if (provider !== "openai" && provider !== "openai-compatible") return { ok: false, reason: m("discover.notOpenai") };
  const key = await (deps.apiKey ?? (() => getSecret(ctx, "api-key")))();
  if (!key) return { ok: false, reason: m("discover.noKey") };
  const model = ctx.config.ai.model.trim();
  const url = `${(effectiveBaseUrl(ctx.config) ?? "").replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = deps.timeoutMs ?? settings.timeoutMs;
  return { ok: true, modelName: model, transport: { url, model, key, timeoutMs, fetch: deps.fetch ?? netFetch(ctx.config), signal: deps.signal, schema, useSchema: true, useNoThinking: deps.noThinking ?? settings.noThinking, generation: 0 } };
}

async function post(transport: Transport, messages: { role: string; content: string }[]): Promise<{ status: number; text: string; generation: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), transport.timeoutMs);
  const onAbort = () => controller.abort();
  transport.signal.addEventListener("abort", onAbort);
  const body: Record<string, unknown> = { model: transport.model, temperature: 0, messages };
  if (transport.useNoThinking) Object.assign(body, NO_THINKING);
  if (transport.useSchema) body.response_format = { type: "json_schema", json_schema: { name: transport.schema.name, strict: true, schema: transport.schema.body } };
  const generation = transport.generation;
  try {
    const response = await transport.fetch(transport.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${transport.key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    noteAiStatus(response.status);
    return { status: response.status, text: await response.text(), generation };
  } catch (error) {
    // A cancel passes through as it is; a timeout and a connection failure become the reason shown for this batch.
    if (transport.signal.aborted) throw error;
    if (controller.signal.aborted) throw new AiFailure(m("discover.timeout", { seconds: Math.round(transport.timeoutMs / 1000) }));
    throw new AiFailure(m("discover.connect", { error: errorMessage(error).slice(0, 120) }));
  } finally {
    clearTimeout(timer);
    transport.signal.removeEventListener("abort", onAbort);
  }
}

/** Sends one request; on 400/422 drops what the gateway refused (named in its message, else the thinking switch first, then the schema) and asks again. */
export async function postAdaptive(transport: Transport, messages: { role: string; content: string }[]): Promise<{ status: number; text: string }> {
  for (;;) {
    const reply = await post(transport, messages);
    if (reply.status !== 400 && reply.status !== 422) return reply;
    if (reply.generation !== transport.generation) continue;
    const text = reply.text.toLowerCase();
    const namesSchema = text.includes("response_format") || text.includes("json_schema");
    const namesThinking = text.includes("chat_template_kwargs") || text.includes("enable_thinking");
    if (transport.useNoThinking && (namesThinking || !namesSchema)) transport.useNoThinking = false;
    else if (transport.useSchema) transport.useSchema = false;
    else return reply;
    transport.generation++;
  }
}

/** The message text of a chat completions reply; empty when the body is not one (a proxy error page, a cut-off body). */
export function answerText(raw: string): string {
  try {
    const content = (JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
  } catch {
    // A proxy error page or truncated body counts as an unreadable answer.
    return "";
  }
}
