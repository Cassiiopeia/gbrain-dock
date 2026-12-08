// gbrain-dock status: EngineStatus from the running supervisor, or computed directly when none runs.

import { managesOllama } from "../core/config.ts";
import { ok, type CommandResult, type EngineStatus, type QueueSnapshot } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { hasSecret } from "../core/secrets.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { probeHealth, probeOllama, type FetchLike } from "../serve/probes.ts";
import { realProcessOps, type ProcessOps } from "../serve/proc.ts";
import { readServerPid } from "../serve/runtime.ts";
import { VERSION } from "../version.ts";

const EMPTY_QUEUE: QueueSnapshot = { running: null, queued: [], recent: [] };

export interface StatusDeps {
  fetch?: FetchLike;
  proc?: ProcessOps;
  engine?: EngineClient | null;
}

/** Status pieces shared by the API and the direct computation. */
export async function buildEngineStatus(
  ctx: Ctx,
  server: EngineStatus["server"],
  queue: QueueSnapshot,
  deps: { fetch?: FetchLike; ollamaState?: EngineStatus["ollama"]["state"] } = {},
): Promise<EngineStatus> {
  const ollama = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: deps.fetch });
  return {
    version: VERSION,
    home: ctx.home,
    server,
    ollama: { reachable: ollama.reachable, model: ollama.model, managed: managesOllama(ctx.config), ...(deps.ollamaState ? { state: deps.ollamaState } : {}) },
    apiKey: { stored: hasSecret(ctx, "api-key") },
    queue,
    update: { auto: ctx.config.update.auto, current: VERSION, latest: null },
  };
}

/** Without a supervisor: the server state comes from /health; the pid only from our own pid file. */
export async function computeStatus(ctx: Ctx, deps: StatusDeps = {}): Promise<EngineStatus> {
  const health = await probeHealth(ctx.config.port, { fetch: deps.fetch, host: ctx.config.bind });
  const record = readServerPid(ctx);
  const pid = record && record.port === ctx.config.port && (deps.proc ?? realProcessOps).isAlive(record.pid) ? record.pid : null;
  const server: EngineStatus["server"] = {
    state: health.ok ? "running" : "stopped",
    pid,
    port: ctx.config.port,
    version: health.version,
    lastError: !health.ok && health.answered ? `port ${ctx.config.port} answers but /health is not ok` : null,
  };
  return buildEngineStatus(ctx, server, EMPTY_QUEUE, deps);
}

export async function statusCommand(ctx: Ctx, _args: ParsedArgs, deps: StatusDeps = {}): Promise<CommandResult> {
  const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
  if (engine) {
    const status = await engine.call<EngineStatus>("GET", "/status");
    if (status.ok) return ok("status", "status", { ...(status.data as EngineStatus), supervised: true });
  }
  return ok("status", "status", { ...(await computeStatus(ctx, deps)), supervised: false });
}
