// `gbrain-dock serve` composition: one gbrain server, its maintenance queue and the engine API, plus clean shutdown.

import { startAction } from "../core/action-log.ts";
import { macBundleOf, removeMacStaging } from "../core/mac-update.ts";
import { existsSync, rmSync } from "node:fs";
import type { RegRunner } from "../core/autostart.ts";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { writeJsonAtomic } from "../core/fsutil.ts";
import { serveUiMount } from "../ui/server.ts";
import { makeAppLog } from "../core/app-log.ts";
import { startEngineApi, type EngineApiDeps } from "./api.ts";
import { connectEngine } from "./client.ts";
import type { FetchLike } from "./probes.ts";
import { globalFolderSessionsHold } from "./global-folder-sessions.ts";
import { realProcessOps, type ProcessCommandLine } from "./proc.ts";
import { claimPortChange, movePort, type PortAssignDeps } from "./port-assign.ts";
import { findFreePort, isPortInUse } from "./ports.ts";
import { MaintenanceQueue } from "./queue.ts";
import { acquireServeLock, type ServeLock } from "./instance-lock.ts";
import { AutoUpdater, type AutoUpdaterDeps } from "./auto-update.ts";
import { SelfUpdater, type SelfUpdateDeps } from "./self-update.ts";
import { hasUpdateJob, readUpdateResult } from "./update-job.ts";
import { createUiToken, readSupervisor, stopRequestPath, supervisorPath, uiTokenPath } from "./runtime.ts";
import { GbrainServer, type ServerDeps } from "./server.ts";
import { OllamaService, type OllamaDeps } from "./ollama.ts";
import { saveOllamaCpuOnly } from "./ollama-url.ts";
import { AutoSaveService } from "../maintenance/auto-save.ts";
import { BackfillService } from "../maintenance/backfill.ts";
import { BackgroundSummaries } from "../maintenance/background-summary.ts";
import { startMetrics } from "../metrics/collect.ts";
import { lastRunStartedAt } from "../maintenance/last-runs.ts";
import { MaintenanceRunner, type MaintenanceDeps } from "../maintenance/runner.ts";
import { MaintenanceScheduler } from "../maintenance/schedule.ts";
import { installGate } from "./quiet.ts";
import { GbrainUpdater, type GbrainUpdaterDeps } from "./gbrain-updater.ts";
import { putBackCopiedBrains, strandedBrainReason } from "../uninstall/brain-aside.ts";
import { heldRecoveryHold } from "../core/gbrain-update.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { recoverCutWork, repairHold } from "./cut-work-recovery.ts";
import { loadConfig, managesOllama } from "../core/config.ts";
import { holdDuringUnfinishedMoveBack, unfinishedMoveBackHold } from "../database/move-back-journal.ts";
import { isBrainDatabaseOff } from "../database/private-server.ts";
import { watchUserStop } from "../database/private-server-with-dock.ts";
import { errorMessage } from "../core/errors.ts";
import { llmReady, providerNeedsKey } from "../core/llm.ts";
import { OnboardingFlow } from "../onboarding/flow.ts";
import { inspectBrain } from "../core/brain.ts";
import { buildFlowTasks, type FlowServices } from "../onboarding/flow-tasks.ts";
import { HealthWatch } from "../onboarding/watch.ts";
import { settleLegacyInstallRecord } from "../core/gbrain-install-record.ts";
import { JobRunner } from "./job-runner.ts";
import { existingGbrainServerHold } from "../onboarding/existing-gbrain-hold.ts";
import { readBrainHolderOrUserServer } from "./user-server-holder.ts";
import { syncManagedHarnessesInOrder, type HarnessSyncDeps } from "./harness-sync.ts";
import { snapshotLegacyConnections } from "../harness/legacy-notice.ts";
import { Steady } from "./steady.ts";

export interface SupervisorDeps {
  /** Repairs left by a stopped start: runs with the serve lock held, before the server and the API. */
  beforeServer?: (ctx: Ctx) => Promise<void>;
  /** Runs at shutdown once the server has stopped: what the server needed goes down after it. */
  afterServer?: (ctx: Ctx) => Promise<void>;
  server?: ServerDeps;
  /** Process list the user's own gbrain server is looked up in (tests pass a stub); default: the real list. */
  processList?: () => Promise<ProcessCommandLine[] | null>;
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
  /** reg.exe runner for the autostart routes and the tray's sign-in item (tests pass a stub). */
  reg?: RegRunner;
  maintenance?: Omit<MaintenanceDeps, "queue">;
  /** Scheduler tick; 0 turns the schedule off (tests). */
  scheduleTickMs?: number;
  /** gbrain update checks; tickMs 0 (the default when scheduleTickMs is 0) turns the automatic check off. */
  gbrainUpdate?: Omit<GbrainUpdaterDeps, "queue" | "server">;
  /** Install flow stubs and the health watch tick; watchTickMs 0 (the default when scheduleTickMs is 0) turns it off. */
  onboarding?: Partial<Pick<FlowServices, "steps" | "harness" | "reg" | "bunPath" | "serveTimeoutMs" | "pollMs">> & { watchTickMs?: number };
  /** Command line that starts the new supervisor after a self update, like this one was started (default: `serve`, plus --home). */
  relaunch?: SelfUpdateDeps["relaunch"];
  /** Start-up re-apply of the managed omp/pi files; runs only when scheduleTickMs is not 0, or when this is given (tests). */
  harnessSync?: Partial<Omit<HarnessSyncDeps, "log">>;
  /** Self update stubs (tests): helper start, progress window, process ops, running exe, poll and timeout values. */
  selfUpdate?: Partial<Omit<SelfUpdateDeps, "stop" | "relaunch">>;
  /** Automatic release check stubs (tests): feed plan, interval and first-check delay. The check runs only when scheduleTickMs is not 0. */
  autoUpdate?: Partial<Pick<AutoUpdaterDeps, "plan" | "intervalMs" | "firstDelayMs">>;
}

export interface Supervisor {
  server: GbrainServer;
  queue: MaintenanceQueue;
  ollama: OllamaService;
  maintenance: MaintenanceRunner;
  gbrainUpdate: GbrainUpdater;
  flow: OnboardingFlow;
  watch: HealthWatch;
  selfUpdate: SelfUpdater;
  autoUpdate: AutoUpdater;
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
type Services = Pick<Supervisor, "server" | "queue" | "ollama" | "maintenance" | "gbrainUpdate" | "flow" | "watch"> & { scheduler: MaintenanceScheduler; background: BackgroundSummaries; backfill: BackfillService; autoSave: AutoSaveService; metrics: { stop(): void }; jobs: JobRunner };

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
    log,
    ...deps.onboarding,
    ctx,
    fetch: deps.fetch,
    exclusive: (label, fn) => queue.submit({ kind: "gbrain_cli", label, run: fn }).result,
    server,
    restartServer: (label) => void queue.restart(label).result.catch((e) => log(`server start failed: ${errorMessage(e)}`)),
    ollama,
  });
  const hasApiKey = () => llmReady(ctx);
  const flow = new OnboardingFlow({ tasks, now: ctx.now, log, record: () => startAction(ctx, "setup.flow") });
  const watchTickMs = deps.onboarding?.watchTickMs ?? (deps.scheduleTickMs === 0 ? 0 : undefined);
  const onEmbeddingRestored = () => queueStaleEmbed(maintenance);
  const needsApiKey = () => providerNeedsKey(loadConfig(ctx.stateDir));
  const isSetUp = () => inspectBrain(ctx).initialized;
  const watch = new HealthWatch({ tasks, flow, isSetUp, hasApiKey, needsApiKey, tickMs: watchTickMs, onEmbeddingRestored, steady: new Steady((line, level) => server.log.write("health", line, level)), now: ctx.now, log });
  return { flow, watch };
}

function makeServices(ctx: Ctx, deps: SupervisorDeps, server: GbrainServer): Services {
  const queue = new MaintenanceQueue(server, { holdReason: holdDuringUnfinishedMoveBack(ctx), restartTimeoutMs: deps.restartTimeoutMs, onEvent: (message) => server.log.write("queue", message), afterBrainWork: () => jobs.apply() });
  // A gbrain server already running (the install flow starts it before Ollama exists) took the old Ollama address
  // from its environment: restart it so its embeddings go to the moved port.
  const onMoved = (url: string) => {
    deps.ollama?.onMoved?.(url);
    if (server.snapshot().state !== "running") return;
    void queue.restart(`restart gbrain server: Ollama moved to ${url}`).result.catch((e) => server.log.write("queue", `restart after the Ollama move failed: ${errorMessage(e)}`));
  };
  const ollama = new OllamaService(ctx, { ...deps.ollama, onMoved });
  const maintenance = new MaintenanceRunner(ctx, { ...deps.maintenance, queue, serverReady: () => server.waitHealthy(120_000), useCpuOnly: async () => (saveOllamaCpuOnly(ctx), await ollama.stop(), await ollama.start()), log: deps.maintenance?.log ?? ((line) => server.log.write("maintenance", line)) });
  const scheduler = new MaintenanceScheduler(
    () => loadConfig(ctx.stateDir).schedule,
    () => {
      // A database turned off leaves nothing to run on
      if (isBrainDatabaseOff(ctx)) return;
      if (maintenance.isRunning) {
        server.log.write("maintenance", "scheduled run skipped: the previous run is still going");
        return;
      }
      maintenance.start({ trigger: "schedule" });
    },
    { now: ctx.now, tickMs: deps.scheduleTickMs, lastRunAt: () => lastRunStartedAt(ctx) },
  );
  const gbrainUpdate = new GbrainUpdater(ctx, {
    fetch: deps.fetch,
    ...deps.gbrainUpdate,
    tickMs: deps.gbrainUpdate?.tickMs ?? (deps.scheduleTickMs === 0 ? 0 : undefined),
    queue,
    server,
    gate: deps.gbrainUpdate?.gate ?? (() => installGate({ ctx, queue, lastActivityAt: () => server.lastActivityAt() })),
    lastToolCallAt: deps.gbrainUpdate?.lastToolCallAt ?? (() => server.activity.lastExternalToolCallAt()),
    sessionsHold: deps.gbrainUpdate?.sessionsHold ?? (() => globalFolderSessionsHold(ctx, () => [process.pid, ...(server.pid ? [server.pid] : [])])),
    log: deps.gbrainUpdate?.log ?? ((line, level) => server.log.write("gbrain-update", line, level)),
  });
  const background = new BackgroundSummaries({
    settings: () => loadConfig(ctx.stateDir).summarize,
    isBusy: () => maintenance.isRunning || isBrainDatabaseOff(ctx),
    summarize: () => void (llmReady(ctx) && maintenance.start({ trigger: "background", steps: ["summarize"] })),
  });
  const session = {
    requestCtx: () => {
      const config = loadConfig(ctx.stateDir);
      config.port = ctx.config.port;
      config.bind = ctx.config.bind;
      config.uiPort = ctx.config.uiPort;
      return { ...ctx, config };
    },
    isServerUp: () => server.snapshot().state === "running",
    fetch: deps.fetch,
  };
  const backfill = new BackfillService({ ...session, log: (line) => server.log.write("backfill", line) });
  const autoSave = new AutoSaveService({ ...session, log: (line) => server.log.write("auto-save", line) });
  const metrics = startMetrics(ctx, { fetch: deps.fetch, tickMs: deps.scheduleTickMs === 0 ? 0 : undefined, log: (line) => server.log.write("metrics", line) });
  const onboarding = makeOnboarding(ctx, deps, server, queue, ollama, maintenance);
  const isScheduleOn = deps.scheduleTickMs !== 0;
  // Jobs start and stop by the existing-gbrain policy; a test with the ticks off keeps its timers off
  const jobs = new JobRunner(
    ctx,
    {
      scheduler: { start: () => isScheduleOn && scheduler.start(), stop: () => scheduler.stop() },
      summaries: { start: () => isScheduleOn && background.start(), stop: () => background.stop() },
      // Saving conversations writes session pages like the import does, so it follows the same switch
      backfill: { start: () => void (isScheduleOn && (backfill.resumeIfInterrupted(), autoSave.start())), stop: () => autoSave.stop() },
      watch: { start: () => onboarding.watch.start(), stop: () => onboarding.watch.stop() },
      gbrainUpdate: { start: () => gbrainUpdate.start(), stop: () => gbrainUpdate.stop() },
      // Managed omp/pi files follow the running app: a new version brings new extension and MCP entry renders.
      // The server follows the switch only after the first start (that one waits for Ollama); switching off stops it
      toolServer: { start: () => void (jobs.hasApplied && server.start()), stop: () => void server.stop() },
      toolFileSync: { start: () => void (shouldSyncHarnesses(deps) && syncManagedHarnessesInOrder(ctx, { ...deps.harnessSync, log: (line, level) => server.log.write("harness", line, level) })) },
    },
    (line) => server.log.write("existing-gbrain", line),
  );
  return { server, queue, ollama, maintenance, gbrainUpdate, scheduler, background, backfill, autoSave, metrics, jobs, ...onboarding };
}

/** Ollama first: the gbrain server embeds queries through it from its first request on. The jobs follow as far as the user's own gbrain allows. */
function startServices(ctx: Ctx, deps: SupervisorDeps, services: Services): void {
  const { server, ollama } = services;
  // Tools an older version connected without asking: listed before any repair or sync rewrites their receipts
  try {
    snapshotLegacyConnections(ctx);
  } catch (e) {
    // The notice is optional: a failed snapshot costs nothing but the notice itself.
    server.log.write("harness", `legacy connection snapshot failed: ${errorMessage(e)}`);
  }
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
  // A record older versions left is trusted only with proof gbrain-dock ran that install; otherwise it is the user's gbrain and no automatic update applies
  const recordOutcome = settleLegacyInstallRecord(ctx);
  if (recordOutcome === "verified-by-install-log") server.log.write("gbrain-update", "gbrain was installed by gbrain-dock (install log found); automatic updates apply");
  else if (recordOutcome === "not-trusted") server.log.write("gbrain-update", "no proof that gbrain-dock installed this gbrain; it is treated as the user's own and is only updated when Update is pressed");
  // The user's own gbrain and brain: no job of gbrain-dock runs in it unless the user switched it on
  services.jobs.apply();
}

/** Tests that turn the ticks off do not touch the harness files unless they ask for it. */
const shouldSyncHarnesses = (deps: SupervisorDeps): boolean => deps.scheduleTickMs !== 0 || deps.harnessSync !== undefined;

async function openEngineApi(ctx: Ctx, deps: SupervisorDeps, token: string, services: Services, selfUpdate: SelfUpdater, shutdown: (reason: string) => void): Promise<ReturnType<typeof startEngineApi>> {
  const { server, queue, ollama, maintenance, gbrainUpdate, flow, watch } = services;
  try {
    const log = makeAppLog(ctx, () => [token]);
    const ui = deps.ui === undefined ? serveUiMount(ctx, token, log) : (deps.ui ?? undefined);
    return startEngineApi({ ctx, log, token, queue, server, ollama, maintenance, backfill: services.backfill, gbrainUpdate, onboarding: { flow, watch }, syncHarnesses: shouldSyncHarnesses(deps) ? (savedCtx) => syncManagedHarnessesInOrder(savedCtx, { ...deps.harnessSync, log: (line, level) => server.log.write("harness", line, level) }) : undefined, fetch: deps.fetch, reg: deps.reg, shutdown, loadUpdate: deps.loadUpdate, selfUpdate, ui, applyJobPolicy: () => services.jobs.apply() }, ctx.config.uiPort);
  } catch (e) {
    // Bun.serve fails here only when it cannot bind the port; the message carries the OS detail.
    rmSync(uiTokenPath(ctx), { force: true });
    throw await uiPortError(ctx, errorMessage(e), deps);
  }
}

/** stop() for the supervisor, also triggered by the stop-request file (gbrain-dock serve --stop). */
function makeShutdown(ctx: Ctx, deps: SupervisorDeps, services: Services, api: ReturnType<typeof startEngineApi>, lock: ServeLock, autoUpdate: AutoUpdater): Pick<Supervisor, "stop" | "stopped"> {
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
      services.autoSave.stop();
      services.gbrainUpdate.stop();
      services.background.stop();
      services.metrics.stop();
      await services.backfill.dispose();
      autoUpdate.stop();
      services.watch.stop();
      if (services.flow.isRunning) await services.flow.idle();
      server.log.write("gbrain-dock", `shutting down: ${reason}`);
      // Let a running job finish its stop/run/start cycle so the brain is never left mid-command.
      await Promise.race([queue.idle(), Bun.sleep(10 * 60_000)]);
      await server.stop();
      await deps.afterServer?.(ctx);
      await services.ollama.stop();
      api.stop(true);
      const record = readSupervisor(ctx);
      if (record?.pid === process.pid) rmSync(supervisorPath(ctx), { force: true });
      rmSync(uiTokenPath(ctx), { force: true });
      lock.release();
      server.log.write("gbrain-dock", "supervisor stopped");
      resolveStopped();
    })();
    return stopping;
  }

  return { stop, stopped };
}

export async function startSupervisor(ctx: Ctx, deps: SupervisorDeps = {}): Promise<Supervisor> {
  // The lock comes first: a second serve for this home is refused before it touches the server, ports or run files.
  const lock = await acquireServeLock(ctx, deps.server?.proc);
  try {
    return await startOwned(ctx, deps, lock);
  } catch (e) {
    // Startup failed after the lock was taken: free it so the next start is not refused by a process that is gone.
    lock.release();
    throw e;
  }
}

async function startOwned(ctx: Ctx, deps: SupervisorDeps, lock: ServeLock): Promise<Supervisor> {
  // Under the lock and before anything opens the brain
  await deps.beforeServer?.(ctx);
  await claimUiPort(ctx, deps, readSupervisor(ctx));
  claimPortChange(ctx, process.pid);
  rmSync(stopRequestPath(ctx), { force: true });

  const server = new GbrainServer(ctx, { harnessCtx: deps.harnessCtx, startHold: () => existingGbrainServerHold(ctx) ?? heldRecoveryHold(ctx) ?? strandedBrainReason([ctx.gbrainHome, dockBrainHome(ctx)]) ?? unfinishedMoveBackHold(ctx) ?? repairHold(ctx) ?? (isBrainDatabaseOff(ctx) ? "its database was turned off by the person" : null), brainHolder: (ownPids) => readBrainHolderOrUserServer(ctx, ownPids, { isAlive: deps.server?.proc?.isAlive, listProcesses: deps.processList }), ...deps.server });
  const orphan = await server.cleanupOrphan();
  if (orphan.note) server.log.write("gbrain-dock", orphan.note);
  for (const { dir, setAside } of putBackCopiedBrains([ctx.gbrainHome, dockBrainHome(ctx)])) {
    server.log.write("gbrain-dock", `gave the brain folder its name back after a cut uninstall: ${dir}${setAside ? ` (a folder a program had made there is kept at ${setAside})` : ""}`);
  }
  await recoverCutWork(ctx, server);

  const services = makeServices(ctx, deps, server);
  const token = createUiToken(ctx);
  // POST /serve/stop and the self update reach stop() through this holder: the API opens before the shutdown that closes it exists.
  const control: Partial<Pick<Supervisor, "stop">> = {};
  const stop = (reason: string) => control.stop!(reason);
  const relaunch = deps.relaunch ?? ((c: Ctx, exe: string) => [exe, "serve", ...(c.isolated ? ["--home", c.home] : [])]);
  const autoView = () => autoUpdate.view();
  const selfUpdate = new SelfUpdater(ctx, services.queue, { serverState: () => server.snapshot().state, autoView, ...deps.selfUpdate, stop, relaunch });
  const autoUpdate = new AutoUpdater({ ctx, queue: services.queue, selfUpdate, gate: (opts) => installGate({ ctx, queue: services.queue, lastActivityAt: () => server.lastActivityAt() }, opts), log: (line) => server.log.write("update", line), ...deps.autoUpdate });
  const api = await openEngineApi(ctx, deps, token, services, selfUpdate, (reason) => void control.stop?.(reason));
  writeJsonAtomic(supervisorPath(ctx), { pid: process.pid, uiPort: ctx.config.uiPort, port: ctx.config.port, startedAt: ctx.now().toISOString() });
  server.log.write("gbrain-dock", `supervisor pid ${process.pid} started; engine API and web UI on 127.0.0.1:${ctx.config.uiPort}`);
  // Leftovers of an interrupted macOS update; a running update keeps its staging folder.
  const leftover = hasUpdateJob(ctx) ? null : removeMacStaging(macBundleOf(process.execPath));
  if (leftover) server.log.write("update", `leftovers of an update not removed: ${leftover}`);
  const previous = readUpdateResult(ctx);
  if (previous) server.log.write("gbrain-dock", `last self update: ${previous.outcome} ${previous.fromVersion} -> ${previous.targetVersion} (running ${previous.runningVersion ?? "none"})${previous.error ? `: ${previous.error}` : ""}`);
  startServices(ctx, deps, services);
  watchUserStop(ctx, server, () => services.queue.restart("start gbrain server: database turned on").result);
  if (deps.scheduleTickMs !== 0) autoUpdate.start();
  const { scheduler: _scheduler, background: _background, backfill: _backfill, autoSave: _autoSave, metrics: _metrics, ...owned } = services;
  const shutdown = makeShutdown(ctx, deps, services, api, lock, autoUpdate);
  control.stop = shutdown.stop;
  return { ...owned, selfUpdate, autoUpdate, token, uiPort: ctx.config.uiPort, ...shutdown };
}
