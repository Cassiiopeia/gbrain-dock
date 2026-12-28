// Minimal MCP client for the local gbrain HTTP server: tools/call over JSON-RPC, the way the
// Java maintenance service did it (one POST per call, SSE or plain JSON answer, page_not_found as "missing").

import { PRODUCT_NAME } from "../core/product.ts";
import { randomUUID } from "node:crypto";
import type { FetchLike } from "../serve/probes.ts";
import { errorMessage } from "../core/errors.ts";
import { noteOwnToolCall } from "../core/own-tool-calls.ts";

export interface McpClient {
  /** Read through the gbrain CLI: every call starts a process, and list_pages is not held to the remote row cap. */
  readonly isCli?: boolean;
  /** tools/call; returns the parsed JSON of the first text block. With missingOk, page_not_found yields null. */
  callTool(name: string, args: Record<string, unknown>, opts?: { missingOk?: boolean }): Promise<unknown>;
  /** null = page_not_found. revision is the text form of the page's revision (null when it has none). */
  getPage(slug: string): Promise<{ revision: unknown } | null>;
  /** Writes the whole page, passing the current revision when the page exists. */
  putPage(slug: string, content: string, ingestedVia?: string): Promise<void>;
  /** Soft delete through gbrain; a missing page is left alone. */
  deletePage(slug: string): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const WRITE_PENDING_POLL_MS = 1_000;
const WRITE_PENDING_LIMIT_MS = 60_000;

/** A write is a single request_id for its whole life: while gbrain answers write_pending (accepted, not final) the same call is repeated with the same id until it settles or the limit passes. */
export async function callWrite(
  mcp: Pick<McpClient, "callTool">,
  name: string,
  args: Record<string, unknown>,
  limitMs = WRITE_PENDING_LIMIT_MS,
  pollMs = WRITE_PENDING_POLL_MS,
): Promise<unknown> {
  const withId = { ...args, request_id: randomUUID() };
  const deadline = Date.now() + limitMs;
  for (;;) {
    try {
      return await mcp.callTool(name, withId);
    } catch (error) {
      // Only an accepted-but-unfinished write is polled again; any other error ends the write.
      if (!/write_pending/.test(errorMessage(error)) || Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
}

/** Jackson JsonNode.asText(defaultValue): scalars as text, containers as "", null/missing as the default. */
export function asTextOr(value: unknown, fallback: string | null): string | null {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/** Jackson JsonNode.asBoolean(defaultValue). */
export function asBooleanOr(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
  }
  return fallback;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function abbreviate(text: string): string {
  return text.length <= 300 ? text : text.slice(0, 300) + "…";
}

/** Streamable HTTP answers with SSE frames (data: {...}); otherwise the body is plain JSON. */
function sseData(raw: string): string {
  for (const line of raw.split("\n")) if (line.startsWith("data: ")) return line.slice("data: ".length);
  return raw;
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    // The server answered something that is not JSON: report it as a call failure with the raw start.
    throw new Error(`${what}: invalid JSON (${errorMessage(e)}): ${abbreviate(text)}`);
  }
}

export function makeMcpClient(opts: { url: string; token: string; fetch?: FetchLike; timeoutMs?: number }): McpClient {
  const fetchImpl = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function callTool(name: string, args: Record<string, unknown>, callOpts: { missingOk?: boolean } = {}): Promise<unknown> {
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
    // The server output line of this call must not read as an AI tool's call
    noteOwnToolCall();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let code: number;
    let raw: string;
    try {
      const response = await fetchImpl(opts.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      code = response.status;
      raw = await response.text();
    } finally {
      clearTimeout(timer);
    }
    if (code >= 400) throw new Error(`gbrain ${name} HTTP ${code}: ${abbreviate(raw)}`);
    const rpc = parseJson(sseData(raw), `gbrain ${name}`);
    const rpcObject = isObject(rpc) ? rpc : {};
    if ("error" in rpcObject) {
      const error = rpcObject.error;
      throw new Error(`gbrain ${name}: ${asTextOr(isObject(error) ? error.message : undefined, "") ?? ""}`);
    }
    const rpcResult = isObject(rpcObject.result) ? rpcObject.result : {};
    const content = rpcResult.content;
    const blocks = Array.isArray(content) ? content : isObject(content) ? Object.values(content) : [];
    let text = "";
    for (const block of blocks) {
      if (isObject(block) && asTextOr(block.type, "") === "text") {
        text = asTextOr(block.text, "") ?? "";
        break;
      }
    }
    const result: unknown = text === "" ? {} : parseJson(text, `gbrain ${name}`);
    const resultObject = isObject(result) ? result : {};
    const errorCode = asTextOr(resultObject.code, asTextOr(resultObject.error, "")) ?? "";
    if (callOpts.missingOk && errorCode === "page_not_found") return null;
    if (asBooleanOr(rpcResult.isError, false) || (errorCode !== "" && "error" in resultObject)) {
      // The whole refusal goes along: its stable fields say the cause, the message is cut short
      throw Object.assign(new Error(`gbrain ${name}: ${abbreviate(text)}`), { gbrain: resultObject });
    }
    return result;
  }

  async function revisionOf(slug: string): Promise<string | null> {
    const page = await callTool("get_page", { slug }, { missingOk: true });
    if (page === null) return null;
    return asTextOr(isObject(page) ? page.revision : undefined, null);
  }

  return {
    callTool,
    async getPage(slug) {
      const page = await callTool("get_page", { slug }, { missingOk: true });
      if (page === null) return null;
      return { revision: asTextOr(isObject(page) ? page.revision : undefined, null) };
    },
    async putPage(slug, content, ingestedVia = PRODUCT_NAME) {
      const args: Record<string, unknown> = { slug, content, ingested_via: ingestedVia };
      const revision = await revisionOf(slug);
      if (revision !== null) args.expected_revision = revision;
      await callWrite({ callTool }, "put_page", args);
    },
    async deletePage(slug) {
      const revision = await revisionOf(slug);
      if (revision === null) return;
      await callTool("delete_page", { slug, expected_revision: revision });
    },
  };
}
