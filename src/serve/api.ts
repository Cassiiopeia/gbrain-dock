// Engine API of `gbrain-dock serve` on 127.0.0.1:<uiPort>: ENGINE_ROUTES from core/contract.ts, each answered with a
// CommandResult envelope. Every /api request must carry X-GBRAIN-DOCK-Token with the content of <stateDir>/run/ui-token.
// Paths outside /api/v1 go to the optional UI mount (the management web UI), which shares the port and token.

import { metricsRoutes } from "./api-metrics.ts";
import { loadConfig, managesOllama } from "../core/config.ts";
import { storeRoutes } from "./api-stores.ts";
import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER, fail, ok, DockError, type CommandResult, type HarnessRequest, type SetupRequest } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import { inspectBrain } from "../core/brain.ts";
import { setSecret } from "../core/secrets.ts";
import type { RegRunner } from "../core/autostart.ts";
import { isTokenMatch } from "../core/token.ts";
import { applyConfigPatch, configCommand, isRestartRequired } from "../commands/config.ts";
import { doctorCommand } from "../commands/doctor.ts";
import { harnessCommand } from "../commands/harness.ts";
import { reconnectHarness, runBrainRestore } from "../commands/brain.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { runSetup, setupResult, type Exclusive } from "../commands/setup.ts";
import { buildEngineStatus } from "../commands/status.ts";
import type { ParsedArgs } from "../cli.ts";
import { probeOllama, type FetchLike } from "./probes.ts";
import { maintenanceViewRoutes } from "./api-maintenance-view.ts";
import { logRoutes, logStreamRoutes, type LogRouteDeps } from "./api-logs.ts";
import { storageRoutes } from "./api-storage.ts";
import { uninstallRoutes } from "./api-uninstall.ts";
import { docsDiscoverRoutes } from "./api-docs-discover.ts";
import { backfillRoutes, type BackfillApi } from "./api-backfill.ts";
import { liveBrainImportRoutes } from "./api-brain-import.ts";
import { activityRoutes } from "./api-activity.ts";
import { memoryRoutes } from "./api-memory.ts";
import { feedbackRoutes } from "./api-feedback.ts";
import { windowRoutes } from "./api-window.ts";
import type { OpenResult } from "../ui/window/open.ts";
import { engineSystemSources } from "../feedback/system-sources.ts";
import { openUrlInBrowser, revealFile } from "../core/open-url.ts";
import type { DocDiscover } from "../maintenance/doc-discover.ts";
import { body, systemRoutes } from "./api-system.ts";
import { updateRoutes, type UpdateRouteDeps } from "./api-update.ts";
import type { AppLog } from "../core/app-log.ts";
import type { MaintenanceQueue } from "./queue.ts";
import { serverLogPath, tailFile } from "./runtime.ts";
import type { GbrainServer } from "./server.ts";
import { ollamaLogPath, type OllamaService } from "./ollama.ts";
import { ALL_STEPS, type MaintenanceRunner } from "../maintenance/runner.ts";
import { maintenanceLogPath } from "../maintenance/ingest.ts";
import { docsFolderStatus, registeredDocsFolder } from "../maintenance/docs-status.ts";
import { openFolderInExplorer, type FolderOpener } from "../core/open-folder.ts";
import { listWorklogs, readWorklog } from "../maintenance/worklog.ts";
import type { MaintenanceStepName, OllamaInstallProgress } from "../core/contract.ts";
import type { ProgressFn } from "../core/download.ts";
import { errorMessage } from "../core/errors.ts";
import { installModel, installOllama } from "../core/ollama-install.ts";
import type { GbrainUpdater } from "./gbrain-updater.ts";
import type { OnboardingFlow } from "../onboarding/flow.ts";
import type { FlowStepId } from "../onboarding/types.ts";
import type { HealthWatch } from "../onboarding/watch.ts";

export interface EngineApiDeps {
  ctx: Ctx;
  token: string;
  queue: MaintenanceQueue;
  server: Pick<GbrainServer, "snapshot">;
  ollama?: Pick<OllamaService, "start" | "stop" | "status" | "snapshot">;
  maintenance?: Pick<MaintenanceRunner, "start" | "status" | "cancel" | "retrySummaryFailures">;
  /** Import of past conversations (absent: those routes answer not_implemented). */
  backfill?: BackfillApi;
  /** Shows a docs folder in Explorer (tests pass a stub). */
  openFolder?: FolderOpener;
  gbrainUpdate?: Pick<GbrainUpdater, "status" | "check" | "apply" | "rollback">;
  /** The document folder discovery job (default: one scanning this PC; tests pass their own). */
  discover?: DocDiscover;
  /** Feedback overrides (tests pass stubs): the browser and file manager openers. */
  feedback?: { openUrl?: (url: string) => Promise<boolean>; revealFile?: (path: string) => void };
  fetch?: FetchLike;
  /** Log writer: failed engine requests are recorded with their route and code. */
  log?: AppLog;
  /** Builds the handler for every path outside /api/v1 from the engine handler (the web UI); 404 when absent. */
  ui?: UiMount;
  /** Automatic install flow and the dashboard's health watch (absent: those routes answer not_implemented). */
  onboarding?: { flow: OnboardingFlow; watch: HealthWatch };
  /** reg.exe runner for the autostart routes (tests pass a stub). */
  reg?: RegRunner;
  /** Starts the WebView2 app window for POST /ui/window/open (tests pass a fake; default: the window launcher). */
  openWindow?: (url: string) => Promise<OpenResult>;
  /** Stops the whole supervisor for POST /serve/stop (absent: that route answers not_implemented). */
  shutdown?: (reason: string) => void;
  /** Loads the update command for GET /update; returns null when this build has none. */
  loadUpdate?: UpdateRouteDeps["loadUpdate"];
  /** Self update behind POST /update/apply and GET /update/progress (absent: the update command swaps the files only). */
  selfUpdate?: UpdateRouteDeps["selfUpdate"];
}

export type UiMount = (engine: (req: Request) => Promise<Response>) => (req: Request) => Promise<Response>;

const NO_ARGS = (command: string, flags: Record<string, string | boolean> = {}): ParsedArgs => ({ command, positionals: [], flags });

function json(result: CommandResult, status?: number): Response {
  const code = status ?? (result.ok ? 200 : result.code === "internal_error" ? 500 : result.code === "not_found" ? 404 : result.code === "unauthorized" ? 401 : result.code === "already_running" ? 409 : 400);
  return new Response(JSON.stringify(result), { status: code, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

export function createEngineHandler(deps: EngineApiDeps): (req: Request) => Promise<Response> {
  const { queue } = deps;
  // A fresh view of config.json per request; port/bind/uiPort stay those the supervisor runs with.
  const requestCtx = (apply: boolean): Ctx => {
    const config = loadConfig(deps.ctx.stateDir);
    config.port = deps.ctx.config.port;
    config.bind = deps.ctx.config.bind;
    config.uiPort = deps.ctx.config.uiPort;
    return { ...deps.ctx, apply, config };
  };
  const needMaintenance = () => {
    if (!deps.maintenance) throw new DockError("not_implemented", "maintenance is not available in this engine");
    return deps.maintenance;
  };
  const needOllama = () => {
    if (!deps.ollama) throw new DockError("not_implemented", "Ollama control is not available in this engine");
    return deps.ollama;
  };
  const needGbrainUpdate = () => {
    if (!deps.gbrainUpdate) throw new DockError("not_implemented", "gbrain update is not available in this engine");
    return deps.gbrainUpdate;
  };
  const needOnboarding = () => {
    if (!deps.onboarding) throw new DockError("not_implemented", "the install flow is not available in this engine");
    return deps.onboarding;
  };
  const needBackfill = () => {
    if (!deps.backfill) throw new DockError("not_implemented", "importing past conversations is not available in this engine");
    return deps.backfill;
  };
  const exclusive: Exclusive = (label, fn) => queue.submit({ kind: "gbrain_cli", label, run: fn }).result;
  const statusDeps = () => ({ fetch: deps.fetch, ollamaState: deps.ollama?.snapshot().state, steady: deps.onboarding?.watch.steady });
  // Progress of the latest Ollama or model install job, for GET /ollama.
  let ollamaInstall: OllamaInstallProgress | null = null;
  const queueOllamaInstall = (label: string, work: (ctx: Ctx, onProgress: ProgressFn) => Promise<string>) =>
    queue.submit({
      kind: "gbrain_cli",
      label,
      stopServer: false,
      run: async () => {
        ollamaInstall = { phase: "queued", pct: null, bytes: 0, total: null, error: null };
        try {
          const detail = await work(requestCtx(true), (p) => (ollamaInstall = { ...p, error: null }));
          ollamaInstall = { phase: "done", pct: 100, bytes: ollamaInstall?.bytes ?? 0, total: ollamaInstall?.total ?? null, error: null };
          return detail;
        } catch (e) {
          // Kept for GET /ollama; the queue records the failure in the job too.
          ollamaInstall = { ...(ollamaInstall ?? { pct: null, bytes: 0, total: null }), phase: "failed", error: errorMessage(e) };
          throw e;
        }
      },
      describe: (detail) => detail,
    }).job;

  const logDeps: LogRouteDeps = {
    requestCtx,
    openFolder: (path) => (deps.openFolder ?? openFolderInExplorer)(path),
    token: deps.token,
    diagnostics: async () => ({
      status: await buildEngineStatus(requestCtx(false), deps.server.snapshot(), queue.snapshot(), { ...statusDeps(), steady: undefined }),
      doctor: (await doctorCommand(requestCtx(false), NO_ARGS("doctor"), { fetch: deps.fetch, supervised: async () => true })).data,
      maintenance: deps.maintenance?.status() ?? null,
    }),
  };
  const streams = logStreamRoutes(logDeps);
  const routes: Record<string, (req: Request, url: URL) => Promise<CommandResult>> = {
    ...systemRoutes({ ctx: deps.ctx, requestCtx, reg: deps.reg, shutdown: deps.shutdown }),
    ...updateRoutes({ requestCtx, loadUpdate: deps.loadUpdate, selfUpdate: deps.selfUpdate }),
    ...docsDiscoverRoutes({ requestCtx, fetch: deps.fetch, discover: deps.discover }),
    ...memoryRoutes({ requestCtx, fetch: deps.fetch, log: deps.log }),
    ...metricsRoutes({ requestCtx }),
    ...storeRoutes({ requestCtx, fetch: deps.fetch, exclusive, isFlowRunning: () => deps.onboarding?.flow.isRunning === true }),
    ...backfillRoutes(needBackfill), ...liveBrainImportRoutes(requestCtx, () => void queue.restart(), (label, run) => queue.submit({ kind: "gbrain_cli", label, stopServer: false, run }).result),
    ...activityRoutes({ maintenance: deps.maintenance, backfill: deps.backfill, queue, gbrainUpdate: deps.gbrainUpdate, selfUpdate: deps.selfUpdate }),
    ...storageRoutes({ requestCtx, openFolder: (path) => (deps.openFolder ?? openFolderInExplorer)(path) }),
    ...uninstallRoutes({ requestCtx }),
    ...logRoutes(logDeps),
    ...windowRoutes({ ctx: deps.ctx, open: deps.openWindow, log: deps.log }),
    ...feedbackRoutes({
      requestCtx,
      uiToken: deps.token,
      system: engineSystemSources({
        requestCtx: () => requestCtx(false),
        gbrainVersion: () => deps.server.snapshot().version,
        ollamaStatus: deps.ollama ? () => deps.ollama!.status() : null,
      }),
      diagnostics: logDeps.diagnostics,
      openUrl: deps.feedback?.openUrl ?? ((url) => openUrlInBrowser(deps.ctx, url)),
      revealFile: deps.feedback?.revealFile ?? ((path) => revealFile(deps.ctx, path)),
      log: deps.log,
    }),
    ...maintenanceViewRoutes({ requestCtx, status: () => needMaintenance().status(), cancel: () => needMaintenance().cancel() }),
    "GET /status": async () => ok("status", "status", await buildEngineStatus(requestCtx(false), deps.server.snapshot(), queue.snapshot(), statusDeps())),
    "GET /doctor": async () => doctorCommand(requestCtx(false), NO_ARGS("doctor"), { fetch: deps.fetch, supervised: async () => true }),
    "POST /setup/plan": async (req) => setupResult(await runSetup(requestCtx(false), await body<SetupRequest>(req), { fetch: deps.fetch, exclusive }), false),
    "POST /setup/apply": async (req) => setupResult(await runSetup(requestCtx(true), await body<SetupRequest>(req), { fetch: deps.fetch, exclusive }), true),
    "PUT /secrets/api-key": async (req) => {
      const secret = await body<{ value?: unknown }>(req);
      if (typeof secret.value !== "string" || !secret.value.trim()) throw new DockError("bad_request", "body must be { value: string }");
      await setSecret(deps.ctx, "api-key", secret.value.trim());
      // Without a brain the server only runs in status mode and never turns healthy, so a restart
      // would just hold the queue; setup starts the server with the key once the brain exists.
      if (!inspectBrain(deps.ctx).initialized) return ok("setup", "applied", { stored: true, job: null }, { apply: true, next: "gbrain-dock setup --apply" });
      const { job } = queue.restart("restart gbrain server with the new API key");
      return ok("setup", "applied", { stored: true, job }, { apply: true });
    },
    "GET /onboarding/flow": async () => ok("onboarding", "status", needOnboarding().flow.view()),
    "POST /onboarding/flow/start": async (req) => {
      const request = await body<{ from?: unknown; trigger?: unknown }>(req);
      if (request.from !== undefined && typeof request.from !== "string") throw new DockError("bad_request", "from must be a flow step id");
      const trigger = request.trigger === "cli" ? "cli" : "onboarding";
      const { view } = needOnboarding().flow.start({ from: request.from as FlowStepId | undefined, trigger });
      return ok("onboarding", view.status === "needs_api_key" ? "needs_api_key" : "started", view, { apply: view.status === "running" });
    },
    "GET /health": async () => ok("health", "status", needOnboarding().watch.view()),
    "POST /health/check": async () => ok("health", "status", await needOnboarding().watch.check()),
    "POST /health/repair": async () => {
      const { watch, flow } = needOnboarding();
      if (flow.isRunning) throw new DockError("already_running", "the install flow is already running");
      watch.repair();
      return ok("health", "started", flow.view(), { apply: true });
    },
    "GET /config": async () => configCommand(requestCtx(false), NO_ARGS("config")),
    "PUT /config": async (req) => {
      const { config, changed } = applyConfigPatch(requestCtx(true), await body<unknown>(req));
      return ok("config", changed.length ? "applied" : "up_to_date", config, { apply: changed.length > 0, next: isRestartRequired(changed) ? "restart gbrain-dock serve to apply port, bind or path changes" : null });
    },
    "GET /harness": async () => harnessCommand(requestCtx(false), { action: "status" }),
    "POST /harness/plan": async (req) => {
      const request = await body<HarnessRequest>(req);
      if (!["install", "remove"].includes(request.operation)) throw new DockError("bad_request", "operation must be install or remove");
      return harnessCommand(requestCtx(false), { action: request.operation, harness: request.harness, target: request.target });
    },
    "POST /harness/apply": async (req) => {
      const request = await body<HarnessRequest>(req);
      if (!["install", "remove"].includes(request.operation)) throw new DockError("bad_request", "operation must be install or remove");
      return harnessCommand(requestCtx(true), { action: request.operation, harness: request.harness, target: request.target });
    },
    "POST /brain/restore": async (req) => {
      const request = await body<{ from?: string }>(req);
      if (typeof request.from !== "string" || !request.from) throw new DockError("bad_request", "from is required");
      const from = request.from;
      const steps = await exclusive("gbrain-dock brain restore", () => runBrainRestore(requestCtx(true), from, makeGbrainRunner(requestCtx(true))));
      steps.push(await reconnectHarness(requestCtx(true)));
      return ok("brain restore", "applied", { from, steps }, { apply: true, next: "restart open AI tool sessions so they load the new token" });
    },
    "GET /queue": async () => ok("serve status", "status", { ...queue.snapshot(), server: deps.server.snapshot() }),
    "POST /server/restart": async () => {
      const { job } = queue.restart();
      return ok("serve restart", "queued", job, { apply: true });
    },
    "GET /logs": async (_req, url) => {
      const lineCount = Math.min(Math.max(Number(url.searchParams.get("tail") ?? 200) || 200, 1), 5000);
      const which = url.searchParams.get("file") ?? "server";
      const files: Record<string, string> = { server: serverLogPath(deps.ctx), maintenance: maintenanceLogPath(deps.ctx), ollama: ollamaLogPath(deps.ctx) };
      if (!files[which]) throw new DockError("bad_request", "file is server, maintenance or ollama");
      return ok("logs", "status", { lines: tailFile(files[which], lineCount) });
    },
    "GET /maintenance": async () => ok("maintenance", "status", needMaintenance().status()),
    "POST /maintenance/run": async (req) => {
      const request = await body<{ steps?: unknown }>(req);
      const steps = request.steps === undefined ? undefined : parseSteps(request.steps);
      const { run } = needMaintenance().start({ trigger: "manual", steps });
      return ok("maintenance", "started", run, { apply: true, next: "gbrain-dock maintenance  (progress)" });
    },
    "POST /ingest": async (req) => {
      const request = await body<{ source?: unknown; folder?: unknown }>(req);
      if (request.source !== undefined && typeof request.source !== "string") throw new DockError("bad_request", "source must be a string");
      if (request.folder !== undefined && typeof request.folder !== "string") throw new DockError("bad_request", "folder must be a string");
      const { run } = needMaintenance().start({ trigger: "manual", steps: ["import", "embed"], source: request.source as string | undefined, folder: request.folder as string | undefined });
      return ok("ingest", "started", run, { apply: true, next: "gbrain-dock maintenance  (progress)" });
    },
    "GET /docs": async () => {
      const ctx = requestCtx(false);
      return ok("docs", "status", docsFolderStatus(ctx, ctx.config, deps.maintenance?.status().running ?? null));
    },
    "POST /docs/open": async (req) => {
      const request = await body<{ path?: unknown }>(req);
      const folder = typeof request.path === "string" ? registeredDocsFolder(requestCtx(false).config, request.path) : null;
      if (!folder) throw new DockError("bad_request", "path is not a registered docs folder");
      (deps.openFolder ?? openFolderInExplorer)(folder);
      return ok("docs", "applied", { opened: folder }, { apply: true });
    },
    "POST /summarize/retry-failed": async () => {
      const { run } = needMaintenance().retrySummaryFailures();
      return ok("summarize", "started", run, { apply: true, next: "gbrain-dock maintenance  (progress)" });
    },
    "POST /summarize": async () => {
      const { run } = needMaintenance().start({ trigger: "manual", steps: ["summarize"] });
      return ok("summarize", "started", run, { apply: true, next: "gbrain-dock maintenance  (progress)" });
    },
    "GET /worklogs": async () => {
      try {
        return ok("worklogs", "status", listWorklogs(deps.ctx));
      } catch (e) {
        // A brain without captured pages yet has no content folder: that is an empty list, not an error.
        if (e instanceof DockError && e.code === "worklog_no_content") return ok("worklogs", "status", []);
        throw e;
      }
    },
    "GET /worklogs/page": async (_req, url) => {
      const date = url.searchParams.get("date") ?? "";
      const id = url.searchParams.get("id") ?? "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[a-z0-9]{1,12}$/.test(id)) throw new DockError("bad_request", "date is YYYY-MM-DD and id is 1-12 of [a-z0-9]");
      const markdown = readWorklog(deps.ctx, date, id);
      if (markdown === null) throw new DockError("not_found", `no worklog ${date}/${id}`);
      return ok("worklogs", "status", { date, id, markdown });
    },
    "GET /ollama": async () => ok("ollama", "status", { ...(await needOllama().status()), install: ollamaInstall }),
    "POST /ollama/install": async () =>
      ok("ollama", "queued", queueOllamaInstall("install Ollama", async (ctx, onProgress) => {
        const result = await installOllama(ctx, { fetch: deps.fetch, onProgress });
        // A fresh install sets ollama.manage; start it now instead of at the next serve start.
        if (deps.ollama && managesOllama(ctx.config) && !(await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: deps.fetch })).reachable) await deps.ollama.start();
        return result.installed ? `installed ${result.exe}` : (result.skippedReason ?? result.exe);
      }), { apply: true }),
    "POST /ollama/model/install": async () =>
      ok("ollama", "queued", queueOllamaInstall("install embedding model", async (ctx, onProgress) => {
        const result = await installModel(ctx, { fetch: deps.fetch, onProgress });
        return `${result.model} (${result.via})`;
      }), { apply: true }),
    "POST /ollama/start": async () => {
      await needOllama().start();
      return ok("ollama", "applied", await needOllama().status(), { apply: true });
    },
    "POST /ollama/stop": async () => {
      await needOllama().stop({ byUser: true });
      return ok("ollama", "applied", await needOllama().status(), { apply: true });
    },
    "GET /gbrain/update": async () => ok("gbrain-update", "status", needGbrainUpdate().status()),
    "POST /gbrain/update/check": async () => ok("gbrain-update", "status", await needGbrainUpdate().check()),
    "POST /gbrain/update/apply": async (req) => {
      const request = await body<{ force?: unknown }>(req);
      try {
        const { started } = await needGbrainUpdate().apply({ trigger: "manual", force: request.force === true });
        return ok("gbrain-update", "started", started, { apply: true, next: "gbrain-dock gbrain-update  (progress)" });
      } catch (e) {
        // Nothing newer for the channel is an answer, not an error.
        if (e instanceof DockError && e.code === "up_to_date") return ok("gbrain-update", "up_to_date", needGbrainUpdate().status());
        throw e;
      }
    },
    "POST /gbrain/update/rollback": async () => {
      const { started } = await needGbrainUpdate().rollback();
      return ok("gbrain-update", "started", started, { apply: true, next: "gbrain-dock gbrain-update  (progress)" });
    },
  };

  const engine = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith(ENGINE_API_PREFIX + "/")) return json(fail("api", new DockError("not_found", `no route ${url.pathname}`)), 404);
    const route = `${req.method} ${url.pathname.slice(ENGINE_API_PREFIX.length)}`;
    if (!isTokenMatch(req.headers.get(ENGINE_TOKEN_HEADER), deps.token)) {
      return json(fail("api", new DockError("unauthorized", `missing or wrong ${ENGINE_TOKEN_HEADER} header`)), 401);
    }
    const stream = streams[route];
    if (stream) {
      try {
        return await stream(req, url);
      } catch (e) {
        // The failure goes to the caller as an error result; the stack is kept in the log.
        deps.log?.error("api", `${route} -> ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        return json(fail(route, e));
      }
    }
    const handler = routes[route];
    if (!handler) return json(fail("api", new DockError("not_found", `no route ${route}`)), 404);
    try {
      const answer = await handler(req, url);
      if (!answer.ok) deps.log?.warn("api", `${route} -> ${answer.code}: ${answer.error?.message ?? ""}`);
      return json(answer);
    } catch (e) {
      // A coded DockError is an answer the caller can act on (warn); anything else is a bug worth a stack (error).
      const failed = fail(route, e);
      if (failed.code === "internal_error") deps.log?.error("api", `${route} -> internal_error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      else deps.log?.warn("api", `${route} -> ${failed.code}: ${failed.error?.message ?? ""}`);
      return json(failed);
    }
  };
  const ui = deps.ui ? deps.ui(engine) : null;
  if (!ui) return engine;
  return (req: Request) => (new URL(req.url).pathname.startsWith(ENGINE_API_PREFIX + "/") ? engine(req) : ui(req));
}

function parseSteps(value: unknown): MaintenanceStepName[] {
  // copy_docs was removed with document copying; a caller that still names it gets the other steps.
  const steps = Array.isArray(value) ? value.filter((step) => step !== "copy_docs") : value;
  if (!Array.isArray(steps) || !steps.length || steps.some((step) => !ALL_STEPS.includes(step as MaintenanceStepName))) {
    throw new DockError("bad_request", `steps is a non-empty list of ${ALL_STEPS.join(", ")}`);
  }
  return steps as MaintenanceStepName[];
}

export function startEngineApi(deps: EngineApiDeps, port: number): ReturnType<typeof Bun.serve> {
  return Bun.serve({ hostname: LOOPBACK_HOST, port, idleTimeout: 0, fetch: createEngineHandler(deps) });
}
