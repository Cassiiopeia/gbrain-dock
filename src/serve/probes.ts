// Read-only network probes shared by doctor, status and the supervisor.

import { LOOPBACK_HOST } from "../core/endpoints.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * How long a loopback probe (gbrain /health, Ollama /api/tags) waits for an answer. Generous on purpose: while a
 * maintenance run keeps the machine busy an answer can take seconds, and a refused connection fails at once anyway.
 */
export const PROBE_TIMEOUT_MS = 10_000;

async function timed(fetchImpl: FetchLike, url: string, timeoutMs: number, init: RequestInit = {}): Promise<Response | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: ac.signal });
  } catch {
    // Network errors and timeouts mean "no answer"; callers report that as unreachable.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface HealthProbe {
  ok: boolean;
  version: string | null;
  /** True when something answered HTTP on the port at all. */
  answered: boolean;
  /** True when gbrain runs in status-only mode: the server is up, no brain exists yet (503 + status "unavailable"). */
  isBrainMissing?: boolean;
}

/** GET /health of a gbrain HTTP server on the loopback host (or opts.host). */
export async function probeHealth(port: number, opts: { fetch?: FetchLike; timeoutMs?: number; host?: string } = {}): Promise<HealthProbe> {
  const host = !opts.host || opts.host === "0.0.0.0" ? LOOPBACK_HOST : opts.host;
  const response = await timed(opts.fetch ?? fetch, `http://${host}:${port}/health`, opts.timeoutMs ?? PROBE_TIMEOUT_MS);
  if (!response) return { ok: false, version: null, answered: false };
  try {
    const body = (await response.json()) as { status?: string; version?: string; contract_version?: number };
    const isHealthy = response.ok && body?.status === "ok";
    // Status-only mode: answers 503 with its own contract, and opens the brain by itself once one exists
    const isBrainMissing = response.status === 503 && body?.status === "unavailable" && typeof body.contract_version === "number";
    return { ok: isHealthy, version: isHealthy ? String(body.version ?? "unknown") : null, answered: true, isBrainMissing };
  } catch {
    // A non-JSON answer is something else on the port, not a healthy gbrain.
    return { ok: false, version: null, answered: true };
  }
}

export interface OllamaProbe {
  reachable: boolean;
  model: boolean;
  models: string[];
}

export function hasOllamaModel(models: string[], wanted: string): boolean {
  const tagged = wanted.includes(":") ? wanted : `${wanted}:latest`;
  return models.some((name) => name === wanted || name === tagged);
}

/** GET <ollama>/api/tags and look for the embedding model. */
export async function probeOllama(url: string, model: string, opts: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<OllamaProbe> {
  const response = await timed(opts.fetch ?? fetch, `${url.replace(/\/+$/, "")}/api/tags`, opts.timeoutMs ?? PROBE_TIMEOUT_MS);
  // Ollama answers /api/tags with 200 and { models: [...] }. Anything else on that port is another program: counting
  // it as Ollama would skip the install and leave the model step waiting on a server that never lists the model.
  if (!response || !response.ok) return { reachable: false, model: false, models: [] };
  try {
    const body = (await response.json()) as { models?: { name?: string; model?: string }[] | null } | null;
    if (!body || typeof body !== "object" || !(Array.isArray(body.models) || body.models === null)) return { reachable: false, model: false, models: [] };
    const models = (body.models ?? []).map((m) => String(m.name ?? m.model ?? "")).filter(Boolean);
    return { reachable: true, model: hasOllamaModel(models, model), models };
  } catch {
    // Not JSON: not Ollama.
    return { reachable: false, model: false, models: [] };
  }
}

/** Any HTTP answer counts as reachable (the company endpoint returns 401/403/405 without a key). */
export async function probeReachable(url: string, opts: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<{ reachable: boolean; status: number | null }> {
  const response = await timed(opts.fetch ?? fetch, url, opts.timeoutMs ?? 4000);
  return { reachable: !!response, status: response ? response.status : null };
}
