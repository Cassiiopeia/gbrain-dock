// Engine API routes of Ollama: status, installing Ollama or a model (with progress), start and stop.

import { loadConfig, managesOllama } from "../core/config.ts";
import { ok, DockError, type CommandResult, type OllamaInstallProgress } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ProgressFn } from "../core/download.ts";
import { errorMessage } from "../core/errors.ts";
import { installModel, installOllama } from "../core/ollama-install.ts";
import type { MaintenanceQueue } from "./queue.ts";
import type { OllamaService } from "./ollama.ts";
import { probeOllama, type FetchLike } from "./probes.ts";

export interface OllamaRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  queue: Pick<MaintenanceQueue, "submit">;
  needOllama: () => Pick<OllamaService, "start" | "stop" | "status">;
  ollama?: Pick<OllamaService, "start">;
  fetch?: FetchLike;
}

/** A model other than the embedding model (the chat model picked on the AI screen), optionally on another server. */
function withModel(ctx: Ctx, request: { model?: unknown; baseUrl?: unknown }): Ctx {
  const model = typeof request.model === "string" ? request.model.trim() : "";
  if (!model) return ctx;
  const url = typeof request.baseUrl === "string" && request.baseUrl.trim() ? request.baseUrl.trim().replace(/\/+$/, "") : ctx.config.ollama.url;
  // Another address is another computer: a failed pull must not place the model into this PC's folder.
  const remote = ctx.config.ollama.remote || url !== ctx.config.ollama.url;
  return { ...ctx, config: { ...ctx.config, ollama: { ...ctx.config.ollama, embeddingModel: model, url, remote } } };
}

export function ollamaRoutes(deps: OllamaRouteDeps): Record<string, (req: Request) => Promise<CommandResult>> {
  // Progress of the latest Ollama or model install job, for GET /ollama.
  let install: OllamaInstallProgress | null = null;
  const isActive = () => install !== null && install.phase !== "done" && install.phase !== "failed";
  const queueInstall = (label: string, work: (ctx: Ctx, onProgress: ProgressFn) => Promise<string>, model?: string) => {
    // Shown until this job runs, so a finished earlier download is not read as this one.
    if (!isActive()) install = { model, phase: "queued", pct: null, bytes: 0, total: null, error: null };
    return deps.queue.submit({
      kind: "gbrain_cli",
      label,
      stopServer: false,
      run: async () => {
        install = { model, phase: "queued", pct: null, bytes: 0, total: null, error: null };
        try {
          const detail = await work(deps.requestCtx(true), (p) => (install = { ...p, model, error: null }));
          install = { model, phase: "done", pct: 100, bytes: install?.bytes ?? 0, total: install?.total ?? null, error: null };
          return detail;
        } catch (e) {
          // Kept for GET /ollama; the queue records the failure in the job too.
          install = { ...(install ?? { pct: null, bytes: 0, total: null }), phase: "failed", error: errorMessage(e) };
          throw e;
        }
      },
      describe: (detail) => detail,
    }).job;
  };

  return {
    "GET /ollama": async () => ok("ollama", "status", { ...(await deps.needOllama().status()), install }),
    "POST /ollama/install": async () =>
      ok("ollama", "queued", queueInstall("install Ollama", async (ctx, onProgress) => {
        const result = await installOllama(ctx, { fetch: deps.fetch, onProgress });
        // A fresh install sets ollama.manage; start it now instead of at the next serve start.
        if (deps.ollama && managesOllama(ctx.config) && !(await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: deps.fetch })).reachable) await deps.ollama.start();
        return result.installed ? `installed ${result.exe}` : (result.skippedReason ?? result.exe);
      }), { apply: true }),
    "POST /ollama/model/install": async (req) => {
      const text = await req.text();
      let request: { model?: unknown; baseUrl?: unknown } = {};
      try {
        request = text.trim() ? (JSON.parse(text) as typeof request) : {};
      } catch {
        throw new DockError("bad_request", "the request body is not valid JSON");
      }
      const model = typeof request.model === "string" && request.model.trim() ? request.model.trim() : undefined;
      const label = model ? "install chat model" : "install embedding model";
      return ok("ollama", "queued", queueInstall(label, async (ctx, onProgress) => {
        const result = await installModel(withModel(ctx, request), { fetch: deps.fetch, onProgress, isChatModel: model !== undefined });
        return `${result.model} (${result.via})`;
      }, model), { apply: true });
    },
    "POST /ollama/start": async () => {
      await deps.needOllama().start();
      return ok("ollama", "applied", await deps.needOllama().status(), { apply: true });
    },
    "POST /ollama/stop": async () => {
      await deps.needOllama().stop({ byUser: true });
      return ok("ollama", "applied", await deps.needOllama().status(), { apply: true });
    },
  };
}
