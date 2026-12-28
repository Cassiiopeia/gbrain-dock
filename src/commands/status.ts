// gbrain-dock status: EngineStatus from the running supervisor, or computed directly when none runs.

import { readUpdateState } from "../core/gbrain-update.ts";
import { aiKeyRejected } from "../core/ai-key-health.ts";
import { loadConfig, managesOllama } from "../core/config.ts";
import { ok, type CommandResult, type EngineStatus, type QueueSnapshot } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { inspectBrain } from "../core/brain.ts";
import { hasSecret } from "../core/secrets.ts";
import { isBrainConfigDamaged } from "../onboarding/set-up-state.ts";
import { llmReady, providerNeedsKey } from "../core/llm.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { probeHealth, probeOllama, type FetchLike, type OllamaProbe } from "../serve/probes.ts";
import { realProcessOps, type ProcessOps } from "../serve/proc.ts";
import { readServerPid } from "../serve/runtime.ts";
import type { Steady } from "../serve/steady.ts";
import { readWindowFallback } from "../ui/window/state.ts";
import { VERSION } from "../version.ts";

const EMPTY_QUEUE: QueueSnapshot = { running: null, queued: [], recent: [] };

/** A status read never waits longer than this for Ollama (restarting, slow or remote); the probe still finishes in the background. */
export const OLLAMA_STATUS_WAIT_MS = 2500;
const lastOllamaProbeByTarget = new Map<string, OllamaProbe>();

/** The Ollama probe within OLLAMA_STATUS_WAIT_MS; later than that the last answer for the same target (or "not reachable") is shown. */
export async function probeOllamaWithinWait(url: string, model: string, opts: { fetch?: FetchLike; waitMs?: number } = {}): Promise<OllamaProbe> {
  const target = `${url}|${model}`;
  const probing = probeOllama(url, model, { fetch: opts.fetch }).then((probe) => (lastOllamaProbeByTarget.set(target, probe), probe));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), opts.waitMs ?? OLLAMA_STATUS_WAIT_MS)));
  const answer = await Promise.race([probing, timedOut]);
  clearTimeout(timer);
  return answer ?? lastOllamaProbeByTarget.get(target) ?? { reachable: false, model: false, models: [] };
}

/** A status read waits this long for a port that accepts but never answers; a closed port answers at once. */
const REACHED_SERVER_WAIT_MS = 1500;

/**
 * gbrain-dock runs no server, but its port may still lead to one: a port forward's process is not gbrain, so no process scan finds it.
 * Read on every status, because a forward opens and closes without gbrain-dock. The state stays "stopped": which brain that
 * server holds is unknown, so no job may write to it.
 */
async function withReachedServer(ctx: Ctx, server: EngineStatus["server"], fetchImpl: FetchLike | undefined): Promise<EngineStatus["server"]> {
  // An error says why nothing started; that stays in view
  if (server.state !== "stopped" || server.lastError) return server;
  const probe = await probeHealth(server.port, { fetch: fetchImpl, host: ctx.config.bind, timeoutMs: REACHED_SERVER_WAIT_MS });
  return probe.ok ? { ...server, version: probe.version, isReachedOnly: true } : server;
}

export interface StatusDeps {
  fetch?: FetchLike;
  proc?: ProcessOps;
  engine?: EngineClient | null;
}

/** Status pieces shared by the API and the direct computation. `steady`: a failed Ollama probe right after a good one is not believed yet. */
export async function buildEngineStatus(
  ctx: Ctx,
  server: EngineStatus["server"],
  queue: QueueSnapshot,
  deps: { fetch?: FetchLike; ollamaState?: EngineStatus["ollama"]["state"]; steady?: Steady } = {},
): Promise<EngineStatus> {
  const shownServer = withReachedServer(ctx, server, deps.fetch);
  const started = performance.now();
  const probed = await probeOllamaWithinWait(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: deps.fetch });
  const ollama = deps.steady ? deps.steady.hold("probe ollama", probed, probed.reachable, `${ctx.config.ollama.url} gave no Ollama answer`, Math.round(performance.now() - started)).shown : probed;
  return {
    version: VERSION,
    home: ctx.home,
    server: await shownServer,
    ollama: { reachable: ollama.reachable, model: ollama.model, managed: managesOllama(ctx.config), ...(deps.ollamaState ? { state: deps.ollamaState } : {}) },
    apiKey: { stored: hasSecret(ctx, "api-key"), ...(aiKeyRejected() ? { rejected: true } : {}) },
    llm: { ready: llmReady(ctx), needsKey: providerNeedsKey(loadConfig(ctx.stateDir)) },
    isBrainReady: inspectBrain(ctx).initialized,
    ...(isBrainConfigDamaged(ctx) ? { isBrainConfigDamaged: true } : {}),
    ...(readUpdateState(ctx).isRestoreNeeded ? { isRestoreNeeded: true } : {}),
    queue,
    update: { auto: ctx.config.update.auto, current: VERSION, latest: null },
    windowFallback: readWindowFallback(ctx),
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
