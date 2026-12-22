import { readFileSync } from "node:fs";
import { isLoopback } from "../core/network.ts";
import type { Finding } from "./types.ts";
import { ITEM_MCP } from "./shared.ts";

export type Live = "connected" | "missing" | "broken" | "preparing" | "unsupported";
const cache = new Map<string, { until: number; result: Promise<Live> }>();

async function initialize(path: string): Promise<Live> {
  try {
    const raw = readFileSync(path, "utf8");
    const entry = path.endsWith(".toml")
      ? (Bun.TOML.parse(raw) as { mcp_servers?: Record<string, Record<string, unknown>> }).mcp_servers?.gbrain
      : JSON.parse(raw).mcpServers?.gbrain;
    if (!entry || entry.enabled === false || entry.disabled === true) return "missing";
    // Never execute configured commands or forward authorization on redirects.
    if (entry.command || entry.bearer_token_env_var || entry.env_http_headers) return "unsupported";
    const url = new URL(entry.url);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) return "unsupported";
    const headers = new Headers();
    const auth = new Headers(entry.http_headers ?? entry.headers).get("authorization");
    if (auth) headers.set("Authorization", auth);
    else if (entry.bearer_token) headers.set("Authorization", "Bearer " + entry.bearer_token);
    headers.set("Content-Type", "application/json");
    headers.set("Accept", "application/json, text/event-stream");
    const response = await fetch(url, {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(2500),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
        protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "gbrain-dock", version: "1" },
      } }),
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); return "broken"; }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    try {
      // SSE may stay open after the first reply.
      while (text.length < 65536) {
        const { value, done } = await reader.read();
        text += decoder.decode(value, { stream: !done });
        const line = text.split(/\r?\n/).find(s => s.startsWith("data:"));
        if (!done && !(line && text.includes(line + "\n")) && !text.includes("\r\n\r\n")) continue;
        const msg = JSON.parse(line ? line.slice(5) : text);
        return msg.jsonrpc === "2.0" && msg.id === 1 && msg.result?.protocolVersion && msg.result?.serverInfo?.name ? "connected" : "broken";
      }
    } finally { void reader.cancel().catch(() => undefined); }
  } catch {
    // Errors may contain credentials.
    return "broken";
  }
  return "broken";
}

export function liveMcp(findings: Finding[], refresh = false): Promise<Live> {
  const entry = findings.find(f => f.item === ITEM_MCP);
  if (!entry || entry.state === "absent") return Promise.resolve("missing");
  const old = cache.get(entry.path);
  if (!refresh && old && old.until > Date.now()) return old.result;
  const result = initialize(entry.path);
  cache.set(entry.path, { until: Date.now() + 30000, result });
  return result;
}
