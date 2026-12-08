// One maintenance run: a queue job that stops the server to import changed document folders and
// embed stale chunks, then the session summaries (worklog), written through the running server's MCP endpoint.
// Runs never overlap: a trigger while one runs is refused (manual) or skipped (schedule).

import { loadConfig, type AppConfig } from "../core/config.ts";
import { DockError, type MaintenanceRun, type MaintenanceStatus, type MaintenanceStep, type MaintenanceStepName } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { getSecret } from "../core/secrets.ts";
import type { MaintenanceQueue } from "../serve/queue.ts";
import { changedTargets, EMBED_ARGS, importArgs, ingestTargets, maintenanceLogPath, markFailed, markImported, markUnchanged, rotateLog, runCliStep } from "./ingest.ts";
import { makeMcpClient, type McpClient } from "./mcp-client.ts";
import { nextRunAt } from "./schedule.ts";
import { makeSummarizer, type Summarizer } from "./summarizer.ts";
import { runWorklog } from "./worklog.ts";
import { m } from "../core/i18n.ts";

export const ALL_STEPS: MaintenanceStepName[] = ["import", "embed", "summarize"];

const LOG_ROTATE_BYTES = 10 * 1024 * 1024;

export interface MaintenanceDeps {
  queue: MaintenanceQueue;
  gbrain?: GbrainRunner;
  /** MCP client for the summaries; null when gbrain-dock holds no MCP token. */
  mcp?: (config: AppConfig) => Promise<McpClient | null>;
  summarizer?: (ctx: Ctx) => Summarizer;
  log?: (line: string) => void;
}

export interface RunRequest {
  trigger: MaintenanceRun["trigger"];
  steps?: MaintenanceStepName[];
  /** Import only this source's folders. */
  source?: string;
  /** Import only this docs folder (a docsFolders path, or one folder a "*" pattern expanded to). */
  folder?: string;
}

export class MaintenanceRunner {
  private current: MaintenanceRun | null = null;
  private last: MaintenanceRun | null = null;
  private readonly gbrain: GbrainRunner;
  private readonly log: (line: string) => void;

  constructor(private readonly ctx: Ctx, private readonly deps: MaintenanceDeps) {
    this.gbrain = deps.gbrain ?? makeGbrainRunner(ctx);
    this.log = deps.log ?? (() => {});
  }

  /** config.json as saved now; port, bind and uiPort stay those the supervisor runs with. */
  private freshCtx(): Ctx {
    const config = loadConfig(this.ctx.stateDir);
    config.port = this.ctx.config.port;
    config.bind = this.ctx.config.bind;
    config.uiPort = this.ctx.config.uiPort;
    return { ...this.ctx, config };
  }

  status(): MaintenanceStatus {
    const { config } = this.freshCtx();
    const next = nextRunAt(config.schedule, this.ctx.now());
    return {
      schedule: { enabled: config.schedule.enabled, days: config.schedule.days, times: config.schedule.times, nextRunAt: next ? next.toISOString() : null },
      summarize: { enabled: config.summarize.enabled, provider: config.ai.provider ?? "none", model: config.ai.model, retentionDays: config.summarize.retentionDays },
      running: this.current ? structuredClone(this.current) : null,
      last: this.last ? structuredClone(this.last) : null,
    };
  }

  get isRunning(): boolean {
    return this.current !== null;
  }

  /** Start a run in the background; the returned promise settles when the whole run ends. */
  start(request: RunRequest): { run: MaintenanceRun; done: Promise<MaintenanceRun> } {
    if (this.current) throw new DockError("already_running", `a maintenance run started at ${this.current.startedAt} is still running`, "wait for it to finish (gbrain-dock maintenance)");
    const run: MaintenanceRun = { trigger: request.trigger, startedAt: this.ctx.now().toISOString(), finishedAt: null, steps: [], issues: [] };
    this.current = run;
    const done = this.execute(run, request)
      .catch((e) => {
        // Every step reports its own failure; this only catches a bug between steps so the run still closes.
        run.issues.push(`maintenance: ${errorMessage(e)}`);
      })
      .finally(() => {
      run.finishedAt = this.ctx.now().toISOString();
      this.last = run;
      this.current = null;
      this.log(`maintenance run finished: ${run.steps.map((s) => `${s.name}=${s.result}`).join(", ")}${run.issues.length ? `; issues: ${run.issues.join(" | ")}` : ""}`);
    });
    return { run: structuredClone(run), done: done.then(() => structuredClone(run)) };
  }

  private async execute(run: MaintenanceRun, request: RunRequest): Promise<void> {
    const ctx = this.freshCtx();
    const steps = new Set(request.steps ?? ALL_STEPS);
    const logPath = maintenanceLogPath(ctx);
    rotateLog(logPath, LOG_ROTATE_BYTES);
    this.log(`maintenance run started (${request.trigger}: ${[...steps].join(", ")})`);

    if (steps.has("import") || steps.has("embed")) {
      try {
        await this.cliJob(ctx, run, steps, request, logPath);
      } catch (e) {
        // The queue already restarted the server; the failure is part of this run's report.
        run.issues.push(`server: ${errorMessage(e)}`);
      }
    }
    if (steps.has("summarize")) await this.summarizeStep(ctx, run);
  }

  /** The part that needs the brain to itself: one queue job, so the server stops once for every import and the embed. */
  private async cliJob(ctx: Ctx, run: MaintenanceRun, steps: Set<MaintenanceStepName>, request: RunRequest, logPath: string): Promise<void> {
    const plan = steps.has("import") ? changedTargets(ctx, ingestTargets(ctx.config, { source: request.source, folder: request.folder })) : { changed: [], unchanged: [], missing: [] };
    run.importing = plan.changed.map(({ source, folder }) => ({ source, folder }));
    markUnchanged(ctx, plan.unchanged);
    for (const target of plan.missing) {
      run.issues.push(`import: folder not found: ${target.folder} (${target.source})`);
      markFailed(ctx, target, m("runner.01"));
    }
    if (steps.has("import") && !plan.changed.length) {
      const step = pushStep(run, "import");
      step.result = "skipped";
      step.detail = plan.unchanged.length ? `no changes in ${plan.unchanged.length} folder(s)` : "no document folders";
    }
    if (!plan.changed.length && !steps.has("embed")) return;

    const { importTimeoutMinutes, embedTimeoutMinutes } = ctx.config.ingest;
    const { result } = this.deps.queue.submit({
      kind: "maintenance",
      label: `${plan.changed.length ? `import ${plan.changed.length} folder(s)` : "no import"}${steps.has("embed") ? " + embed" : ""}`,
      run: async () => {
        for (const target of plan.changed) {
          const step = pushStep(run, "import");
          const outcome = await runCliStep(this.gbrain, "import", importArgs(ctx.config, target), importTimeoutMinutes * 60_000, logPath, ctx.now);
          Object.assign(step, stepView(outcome), { detail: `${target.source}: ${target.folder}${outcome.detail ? ` (${outcome.detail})` : ""}` });
          if (outcome.ok) markImported(ctx, target, target.fingerprint, target.docCount);
          else markFailed(ctx, target, outcome.issue ?? outcome.result);
          if (outcome.issue) run.issues.push(outcome.issue);
        }
        if (steps.has("embed")) {
          const step = pushStep(run, "embed");
          const outcome = await runCliStep(this.gbrain, "embed", EMBED_ARGS, embedTimeoutMinutes * 60_000, logPath, ctx.now);
          Object.assign(step, stepView(outcome));
          if (outcome.issue) run.issues.push(outcome.issue);
        }
        return null;
      },
    });
    await result;
  }

  private async summarizeStep(ctx: Ctx, run: MaintenanceRun): Promise<void> {
    if (!ctx.config.summarize.enabled) return;
    const step = pushStep(run, "summarize");
    const started = Date.now();
    try {
      const mcp = await (this.deps.mcp ?? defaultMcp(ctx))(ctx.config);
      if (!mcp) {
        step.result = "skipped";
        step.detail = "no MCP token (gbrain-dock setup --apply issues one)";
        return;
      }
      const summarize = (this.deps.summarizer ?? ((c: Ctx) => makeSummarizer(c)))(ctx);
      // Serialized with the other queue jobs, but the server keeps running: the summaries go through MCP.
      const { result } = this.deps.queue.submit({
        kind: "summarize",
        label: "summarize sessions into worklog pages",
        stopServer: false,
        run: () => runWorklog(ctx, { mcp, summarize, log: this.log, progress: (text) => (step.detail = text) }),
        describe: (value) => value.text,
      });
      const outcome = await result;
      step.result = outcome.failures.length ? `${m("runner.02", { length: outcome.failures.length })}` : "ok";
      step.detail = outcome.text;
      for (const failure of outcome.failures) run.issues.push(`${m("runner.03")}${failure}`);
    } catch (e) {
      // A failed summary run is reported; the next run retries every session whose hash is not stored.
      step.result = "failed";
      step.detail = errorMessage(e);
      run.issues.push(`${m("runner.03")}${errorMessage(e)}`);
    } finally {
      step.seconds = seconds(started);
    }
  }
}

function defaultMcp(ctx: Ctx): (config: AppConfig) => Promise<McpClient | null> {
  return async (config) => {
    const token = await getSecret(ctx, "mcp-token");
    if (!token) return null;
    const host = !config.bind || config.bind === "0.0.0.0" ? "127.0.0.1" : config.bind;
    return makeMcpClient({ url: `http://${host}:${config.port}/mcp`, token });
  };
}

function pushStep(run: MaintenanceRun, name: MaintenanceStepName): MaintenanceStep {
  const step: MaintenanceStep = { name, result: "running", seconds: 0, detail: null };
  run.steps.push(step);
  return step;
}

function stepView(outcome: MaintenanceStep): Pick<MaintenanceStep, "result" | "seconds" | "detail"> {
  return { result: outcome.result, seconds: outcome.seconds, detail: outcome.detail };
}

function seconds(startedMs: number): number {
  return Math.round((Date.now() - startedMs) / 1000);
}
