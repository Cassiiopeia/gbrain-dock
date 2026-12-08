// `gbrain-dock serve` composition: one gbrain server, its maintenance queue and the engine API, plus clean shutdown.

import { existsSync, rmSync } from "node:fs";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { writeJsonAtomic } from "../core/fsutil.ts";
import { serveUiMount } from "../ui/server.ts";
import { startEngineApi, type EngineApiDeps } from "./api.ts";
import { connectEngine } from "./client.ts";
import type { FetchLike } from "./probes.ts";
import { realProcessOps } from "./proc.ts";
import { claimPortChange, movePort, type PortAssignDeps } from "./port-assign.ts";
import { findFreePort, isPortInUse } from "./ports.ts";
import { MaintenanceQueue } from "./queue.ts";
import { createUiToken, readSupervisor, stopRequestPath, supervisorPath, uiTokenPath } from "./runtime.ts";
import { GbrainServer, type ServerDeps } from "./server.ts";
import { OllamaService, type OllamaDeps } from "./ollama.ts";
import { MaintenanceRunner, type MaintenanceDeps } from "../maintenance/runner.ts";
import { MaintenanceScheduler } from "../maintenance/schedule.ts";
import { GbrainUpdater, type GbrainUpdaterDeps } from "./gbrain-updater.ts";
import { recoverInterruptedUpdate } from "../core/gbrain-update.ts";
import { loadConfig, managesOllama } from "../core/config.ts";
import { errorMessage } from "../core/errors.ts";
import { llmReady } from "../core/llm.ts";
import { OnboardingFlow } from "../onboarding/flow.ts";
import { buildFlowTasks, type FlowServices } from "../onboarding/flow-tasks.ts";
import { HealthWatch } from "../onboarding/watch.ts";

export interface SupervisorDeps {
  server?: ServerDeps;
  fetch?: FetchLike;
  /** How often the stop-request file is checked. */
  stopPollMs?: number;
  restartTimeoutMs?: number;
  loadUpdate?: EngineApiDeps["loadUpdate"];
  /** TCP check of the UI port before binding it. */
  uiPortInUse?: (port: number) => Promise<boolean>;
  /** Free port to move to when the UI port is taken. */
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  /** Harness context for rewiring after a port move (tests pass a stub). */
  harnessCtx?: PortAssignDeps["harnessCtx"];
  /** Web UI mounted next to the engine API; defaults to the management UI, null serves the API only. */
  ui?: EngineApiDeps["ui"] | null;
  ollama?: OllamaDeps;
  maintenance?: Omit<MaintenanceDeps, "queue">;
  /** Scheduler tick; 0 turns the schedule off (tests). */
  scheduleTickMs?: number;
  /** gbrain update checks; tickMs 0 (the default when scheduleTickMs is 0) turns the automatic check off. */
  gbrainUpdate?: Omit<GbrainUpdaterDeps, "queue" | "server">;
  /** Install flow stubs and the health watch tick; watchTickMs 0 (the default when scheduleTickMs is 0) turns it off. */
  onboarding?: Partial<Pick<FlowServices, "steps" | "harness" | "reg" | "serveTimeoutMs" | "pollMs">> & { watchTickMs?: number };
}

export interface Supervisor {
  server: GbrainServer;
  queue: MaintenanceQueue;
  ollama: OllamaService;
  maintenance: MaintenanceRunner;
  gbrainUpdate: GbrainUpdater;
  flow: OnboardingFlow;
  watch: HealthWatch;
  token: string;
  uiPort: number;
  /** Stop the server (whole process tree) and the API; safe to call more than once. */
  stop(reason?: string): Promise<void>;
  /** Settles once stop() has finished. */
  stopped: Promise<void>;
}

/** ui_port_in_use with a free port to move to. */
export async function uiPortError(ctx: Ctx, detail: string, deps: Pick<SupervisorDeps, "freePort"> = {}): Promise<DockError> {
  const suggested = await (deps.freePort ?? findFreePort)(ctx.config.uiPort + 1, [ctx.config.port]);
  const portArg = suggested ?? "<free port>";
  return new DockError(
    "ui_port_in_use",
    `cannot listen on 127.0.0.1:${ctx.config.uiPort} (web UI and engine API): ${detail}; gbrain-dock leaves that program running${suggested ? `. Port ${suggested} is free` : ""}`,
    `gbrain-dock config --set uiPort=${portArg} --apply, then start gbrain-dock again`,
  );
}

type SupervisorRecord = ReturnType<typeof readSupervisor>;

/** Refuses a second gbrain-dock; a UI port taken by another program moves this gbrain-dock to a free one. */
async function claimUiPort(ctx: Ctx, deps: SupervisorDeps, existing: SupervisorRecord): Promise<void> {
  if (existing && existing.pid !== process.pid && realProcessOps.isAlive(existing.pid) && (await connectEngine(ctx, { fetch: deps.fetch }))) {
    throw new DockError("already_running", `gbrain-dock serve is already running (pid ${existing.pid}, engine API port ${existing.uiPort})`, "gbrain-dock serve --status");
  }
  // A process on the UI port would shadow the engine API. Another gbrain-dock still starting there is refused, so a second
  // start never touches the first one's server; any other program keeps the port and this gbrain-dock moves to a free one.
  const uiPortInUse = deps.uiPortInUse ?? ((port: number) => isPortInUse(port));
  if (await uiPortInUse(ctx.config.uiPort)) {
    const isOwnStarting = !!existing && existing.pid !== process.pid && realProcessOps.isAlive(existing.pid) && existing.uiPort === ctx.config.uiPort;
    const moved = isOwnStarting ? null : await movePort(ctx, "uiPort", { inUse: uiPortInUse, freePort: deps.freePort, harnessCtx: deps.harnessCtx, shownBy: process.pid });
    if (!moved) throw await uiPortError(ctx, isOwnStarting ? `gbrain-dock (pid ${existing!.pid}) is still starting on it` : "another program already listens on it", deps);
  }
}

/** Everything the supervisor owns besides the engine API. */
type Services = Pick<Supervisor, "server" | "queue" | "ollama" | "maintenance" | "gbrainUpdate" | "flow" | "watch"> & { scheduler: MaintenanceScheduler };

/**
 * Chunks written while Ollama or the embedding model was missing have no embedding yet: one maintenance run of
 * `gbrain embed --stale` fills them. Throws already_running while another run goes (the watch tries again later).
 */
export function queueStaleEmbed(maintenance: Pick<MaintenanceRunner, "start">): void {
  void maintenance.start({ trigger: "recovery", steps: ["embed"] });
}

/** The install flow over this supervisor's services, and the health watch that repairs with it. */
function makeOnboarding(ctx: Ctx, deps: SupervisorDeps, server: GbrainServer, queue: MaintenanceQueue, ollama: OllamaService, maintenance: MaintenanceRunner): Pick<Services, "flow" | "watch"> {
  const log = (line: string) => server.log.write("onboarding", line);
  const tasks = buildFlowTasks({
    ...deps.onboarding,
    ctx,
    fetch: deps.fetch,
    exclusive: (label, fn) => queue.submit({ kind: "gbrain_cli", label, run: fn }).result,
    server,
    restartServer: (label) => void queue.restart(label).result.catch((e) => log(`server start failed: ${errorMessage(e)}`)),
    ollama,
  });
  const hasApiKey = () => llmReady(ctx);
  const flow = new OnboardingFlow({ tasks, hasApiKey, now: ctx.now, log });
  const watchTickMs = deps.onboarding?.watchTickMs ?? (deps.scheduleTickMs === 0 ? 0 : undefined);
  const onEmbeddingRestored = () => queueStaleEmbed(maintenance);
  const watch = new HealthWatch({ tasks, flow, hasApiKey, tickMs: watchTickMs, onEmbeddingRestored, now: ctx.now, log });
  return { flow, watch };
}

async function recoverGbrainUpdate(ctx: Ctx, server: GbrainServer): Promise<void> {
  try {
    const recovered = await recoverInterruptedUpdate(ctx, realProcessOps.isAlive);
    if (recovered) server.log.write("gbrain-update", recovered);
  } catch (e) {
    // The backup folder stays in place for a manual restore; the server start reports a missing gbrain itself.
    server.log.write("gbrain-update", `recovery after an interrupted update failed: ${errorMessage(e)}`);
  }
}

function makeServices(ctx: Ctx, deps: SupervisorDeps, server: GbrainServer): Services {
  const queue = new MaintenanceQueue(server, { restartTimeoutMs: deps.restartTimeoutMs, onEvent: (message) => server.log.write("queue", message) });
  const ollama = new OllamaService(ctx, deps.ollama);
  const maintenance = new MaintenanceRunner(ctx, { ...deps.maintenance, queue, log: deps.maintenance?.log ?? ((line) => server.log.write("maintenance", line)) });
  const scheduler = new MaintenanceScheduler(
    () => loadConfig(ctx.stateDir).schedule,
    () => {
      if (maintenance.isRunning) {
        server.log.write("maintenance", "scheduled run skipped: the previous run is still going");
        return;
      }
      maintenance.start({ trigger: "schedule" });
    },
    { now: ctx.now, tickMs: deps.scheduleTickMs },
  );
  const gbrainUpdate = new GbrainUpdater(ctx, {
    fetch: deps.fetch,
    ...deps.gbrainUpdate,
    tickMs: deps.gbrainUpdate?.tickMs ?? (deps.scheduleTickMs === 0 ? 0 : undefined),
    queue,
    server,
    log: deps.gbrainUpdate?.log ?? ((line) => server.log.write("gbrain-update", line)),
  });
  return { server, queue, ollama, maintenance, gbrainUpdate, scheduler, ...makeOnboarding(ctx, deps, server, queue, ollama, maintenance) };
}

/** Ollama first: the gbrain server embeds queries through it from its first request on. */
function startServices(ctx: Ctx, deps: SupervisorDeps, services: Services): void {
  const { server, ollama } = services;
  void (async () => {
    if (managesOllama(ctx.config)) {
      try {
        await ollama.start();
      } catch (e) {
        // Ollama keeps its own state and retry; gbrain starts anyway (search without embeddings still works).
        server.log.write("ollama", `start failed: ${errorMessage(e)}`);
      }
    }
    await server.start();
  })();
  if (deps.scheduleTickMs !== 0) services.scheduler.start();
  services.gbrainUpdate.start();
  services.watch.start();
}

async function openEngineApi(ctx: Ctx, deps: SupervisorDeps, token: string, services: Services): Promise<ReturnType<typeof startEngineApi>> {
  const { server, queue, ollama, maintenance, gbrainUpdate, flow, watch } = services;
  try {
    const ui = deps.ui === undefined ? serveUiMount(ctx, token) : (deps.ui ?? undefined);
    return startEngineApi({ ctx, token, queue, server, ollama, maintenance, gbrainUpdate, onboarding: { flow, watch }, fetch: deps.fetch, loadUpdate: deps.loadUpdate, ui }, ctx.config.uiPort);
  } catch (e) {
    // Bun.serve fails here only when it cannot bind the port; the message carries the OS detail.
    rmSync(uiTokenPath(ctx), { force: true });
    throw await uiPortError(ctx, errorMessage(e), deps);
  }
}

/** stop() for the supervisor, also triggered by the stop-request file (gbrain-dock serve --stop). */
function makeShutdown(ctx: Ctx, deps: SupervisorDeps, services: Services, api: ReturnType<typeof startEngineApi>): Pick<Supervisor, "stop" | "stopped"> {
  const { server, queue } = services;
  let resolveStopped!: () => void;
  const stopped = new Promise<void>((resolve) => (resolveStopped = resolve));
  let stopping: Promise<void> | null = null;

  const poll = setInterval(() => {
    if (existsSync(stopRequestPath(ctx))) {
      rmSync(stopRequestPath(ctx), { force: true });
      void stop("stop requested (gbrain-dock serve --stop)");
    }
  }, deps.stopPollMs ?? 1000);

  function stop(reason = "stop"): Promise<void> {
    if (stopping) return stopping;
    stopping = (async () => {
      clearInterval(poll);
      services.scheduler.stop();
      services.gbrainUpdate.stop();
      services.watch.stop();
      if (services.flow.isRunning) await services.flow.idle();
      server.log.write("gbrain-dock", `shutting down: ${reason}`);
      // Let a running job finish its stop/run/start cycle so the brain is never left mid-command.
      await Promise.race([queue.idle(), Bun.sleep(10 * 60_000)]);
      await server.stop();
      await services.ollama.stop();
      api.stop(true);
      const record = readSupervisor(ctx);
      if (record?.pid === process.pid) rmSync(supervisorPath(ctx), { force: true });
      rmSync(uiTokenPath(ctx), { force: true });
      server.log.write("gbrain-dock", "supervisor stopped");
      resolveStopped();
    })();
    return stopping;
  }

  return { stop, stopped };
}

export async function startSupervisor(ctx: Ctx, deps: SupervisorDeps = {}): Promise<Supervisor> {
  await claimUiPort(ctx, deps, readSupervisor(ctx));
  claimPortChange(ctx, process.pid);
  rmSync(stopRequestPath(ctx), { force: true });

  const server = new GbrainServer(ctx, { harnessCtx: deps.harnessCtx, ...deps.server });
  const orphan = await server.cleanupOrphan();
  if (orphan.note) server.log.write("gbrain-dock", orphan.note);
  await recoverGbrainUpdate(ctx, server);

  const services = makeServices(ctx, deps, server);
  const token = createUiToken(ctx);
  const api = await openEngineApi(ctx, deps, token, services);
  writeJsonAtomic(supervisorPath(ctx), { pid: process.pid, uiPort: ctx.config.uiPort, port: ctx.config.port, startedAt: ctx.now().toISOString() });
  server.log.write("gbrain-dock", `supervisor pid ${process.pid} started; engine API and web UI on 127.0.0.1:${ctx.config.uiPort}`);
  startServices(ctx, deps, services);
  const { scheduler: _scheduler, ...owned } = services;
  return { ...owned, token, uiPort: ctx.config.uiPort, ...makeShutdown(ctx, deps, services, api) };
}
