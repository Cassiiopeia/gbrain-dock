// Client for the engine API of a running `gbrain-dock serve` (used by CLI commands to delegate to the supervisor).

import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { engineApiUrl } from "../core/endpoints.ts";
import type { FetchLike } from "./probes.ts";
import { readSupervisor, readUiToken } from "./runtime.ts";

export interface EngineClient {
  base: string;
  call<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, timeoutMs?: number): Promise<CommandResult<T>>;
  /** The response as it is (a file download); the caller checks the status. Test stubs of the client leave it out. */
  raw?(method: "GET" | "POST", path: string, body?: unknown, timeoutMs?: number): Promise<Response>;
}

export function makeEngineClient(base: string, token: string, fetchImpl: FetchLike = fetch): EngineClient {
  return {
    base,
    async raw(method, path, body, timeoutMs = 600_000) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        return await fetchImpl(`${base}${path.startsWith(ENGINE_API_PREFIX) ? path.slice(ENGINE_API_PREFIX.length) : path}`, {
          method,
          headers: { [ENGINE_TOKEN_HEADER]: token, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: ac.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    },
    async call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, timeoutMs = 600_000) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${base}${path.startsWith(ENGINE_API_PREFIX) ? path.slice(ENGINE_API_PREFIX.length) : path}`, {
          method,
          headers: { [ENGINE_TOKEN_HEADER]: token, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: ac.signal,
        });
        return (await response.json()) as CommandResult<T>;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** A client for the supervisor of this state dir, or null when none answers. */
export async function connectEngine(ctx: Ctx, opts: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<EngineClient | null> {
  const token = readUiToken(ctx);
  if (!token) return null;
  const record = readSupervisor(ctx);
  const port = record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort;
  const client = makeEngineClient(engineApiUrl(port), token, opts.fetch);
  try {
    const status = await client.call("GET", "/status", undefined, opts.timeoutMs ?? 3000);
    return status && status.ok ? client : null;
  } catch {
    // Refused, timed out or not JSON: no supervisor to delegate to.
    return null;
  }
}
