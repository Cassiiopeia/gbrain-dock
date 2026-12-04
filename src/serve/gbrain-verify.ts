// Checks run on the server after a gbrain update or rollback: /health, MCP initialize + tools/list, one search, harness status.

import { PRODUCT_NAME } from "../core/product.ts";
import type { Ctx } from "../core/context.ts";
import { harnessCommand } from "../commands/harness.ts";
import { probeHealth, type FetchLike } from "./probes.ts";

export interface VerifyInput {
  ctx: Ctx;
  expectedVersion: string | null;
  token: string;
  /** Harness snapshot taken before the update. */
  harnessBefore: string;
}

/** Text of an MCP answer: SSE frames carry the JSON-RPC message in a data: line. */
function rpcBody(raw: string): Record<string, unknown> | null {
  const line = raw.split("\n").find((l) => l.startsWith("data:"));
  try {
    const parsed = JSON.parse(line ? line.slice(5) : raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    // Not JSON: the caller reports the raw start.
    return null;
  }
}

async function mcpCall(fetchImpl: FetchLike, url: string, token: string, id: number, method: string, params: unknown): Promise<Record<string, unknown>> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60_000);
  let status: number;
  let raw: string;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: ac.signal,
    });
    status = res.status;
    raw = await res.text();
  } finally {
    clearTimeout(timer);
  }
  if (status !== 200) throw new Error(`MCP ${method}: HTTP ${status} ${raw.slice(0, 200)}`);
  const body = rpcBody(raw);
  if (!body) throw new Error(`MCP ${method}: not JSON-RPC: ${raw.slice(0, 200)}`);
  if (body.error) throw new Error(`MCP ${method}: ${JSON.stringify(body.error).slice(0, 300)}`);
  const result = body.result;
  if (!result || typeof result !== "object") throw new Error(`MCP ${method}: no result`);
  return result as Record<string, unknown>;
}

const normalizeVersion = (v: string) => v.trim().replace(/^v/, "");

/** /health, MCP initialize + tools/list, one search and the harness snapshot; throws on the first failure. */
export async function verifyGbrain(input: VerifyInput, deps: { fetch?: FetchLike; harnessSnapshot: (ctx: Ctx) => Promise<string> }): Promise<string[]> {
  const { ctx } = input;
  const fetchImpl = deps.fetch ?? fetch;
  const passed: string[] = [];
  const health = await probeHealth(ctx.config.port, { fetch: fetchImpl, host: ctx.config.bind, timeoutMs: 5000 });
  if (!health.ok) throw new Error("/health does not answer ok");
  if (input.expectedVersion && health.version && health.version !== "unknown" && normalizeVersion(health.version) !== normalizeVersion(input.expectedVersion)) {
    throw new Error(`/health reports ${health.version}, expected ${input.expectedVersion}`);
  }
  passed.push(`health ok (${health.version})`);
  const host = !ctx.config.bind || ctx.config.bind === "0.0.0.0" ? "127.0.0.1" : ctx.config.bind;
  const url = `http://${host}:${ctx.config.port}/mcp`;
  const init = await mcpCall(fetchImpl, url, input.token, 1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gbrain-dock-gbrain-update", version: "1" } });
  const serverName = (init.serverInfo as { name?: string } | undefined)?.name ?? "?";
  const tools = await mcpCall(fetchImpl, url, input.token, 2, "tools/list", {});
  const names = Array.isArray(tools.tools) ? (tools.tools as { name?: string }[]).map((t) => t.name) : [];
  if (!names.includes("search")) throw new Error(`MCP tools/list has no search tool (${names.length} tools)`);
  passed.push(`mcp ok (${serverName}, ${names.length} tools)`);
  const search = await mcpCall(fetchImpl, url, input.token, 3, "tools/call", { name: "search", arguments: { query: `${PRODUCT_NAME} update check`, limit: 1 } });
  if (search.isError === true) {
    const text = Array.isArray(search.content) ? (search.content as { text?: string }[]).map((c) => c.text ?? "").join(" ") : "";
    throw new Error(`MCP search failed: ${text.slice(0, 300)}`);
  }
  passed.push("search ok");
  const harnessAfter = await deps.harnessSnapshot(ctx);
  if (harnessAfter !== input.harnessBefore) throw new Error(`harness status changed: before [${input.harnessBefore}] after [${harnessAfter}]`);
  passed.push("harness status unchanged");
  return passed;
}

/** Each detected harness target and its connection, sorted, as one line. */
export async function defaultHarnessSnapshot(ctx: Ctx): Promise<string> {
  const result = await harnessCommand({ ...ctx, apply: false }, { action: "status" });
  if (!result.ok) return `error:${result.code}`;
  const data = result.data as { mcpTokenStored: boolean; harnesses: { id: string; targets: { target: { id: string }; connection: string }[] }[] };
  const rows = data.harnesses.flatMap((h) => h.targets.map((t) => `${h.id}/${t.target.id}=${t.connection}`)).sort();
  return [`token=${data.mcpTokenStored}`, ...rows].join(" ");
}

/**
 * After a gbrain update (or rollback) passed its checks: gbrain's official setup runs again where gbrain-dock ran it before,
 * and gbrain-dock's own items are re-applied. Profiles the user turned off and items edited by hand are skipped by the plans
 * themselves. Throws when a step fails or a connection changed, so the caller rolls back.
 */
export async function reapplyHarness(ctx: Ctx, harnessBefore: string, deps: { harnessSnapshot: (ctx: Ctx) => Promise<string>; apply?: typeof harnessCommand }): Promise<string> {
  const result = await (deps.apply ?? harnessCommand)({ ...ctx, apply: true }, { action: "apply", refreshOfficial: true });
  if (!result.ok) throw new Error(`AI tool connections not re-applied: ${result.error?.message ?? result.code}`);
  const data = result.data as { results?: { results: { outcome: string; summary?: string; detail?: string }[] }[]; optedOut?: string[] } | undefined;
  const stepResults = (data?.results ?? []).flatMap((r) => r.results);
  const done = stepResults.filter((s) => !s.outcome.startsWith("skipped") && s.outcome !== "unchanged" && s.outcome !== "kept_modified" && s.outcome !== "failed");
  const handEdited = stepResults.filter((s) => s.outcome === "skipped_modified" || s.outcome === "kept_modified").length;
  const failed = stepResults.filter((s) => s.outcome === "failed");
  if (failed.length) throw new Error(`AI tool connections not re-applied: ${failed.map((s) => s.detail ?? s.summary ?? "failed").join("; ")}`);
  const after = await deps.harnessSnapshot(ctx);
  if (after !== harnessBefore) throw new Error(`harness status changed after re-applying: before [${harnessBefore}] after [${after}]`);
  const turnedOff = data?.optedOut?.length ?? 0;
  const kept = [turnedOff ? `${turnedOff} turned-off profile(s)` : "", handEdited ? `${handEdited} hand-edited item(s)` : ""].filter(Boolean).join(", ");
  return `AI tool connections re-applied (${done.length} step(s)${kept ? `; left alone: ${kept}` : ""})`;
}
