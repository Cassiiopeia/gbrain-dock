// gbrain-dock onboard [--api-key-file <path> | --api-key-stdin] [--from <step>] [--status] [--open]
// Runs the automatic install flow of the running gbrain-dock serve (started in the background when none runs) and waits for
// it: the same flow the onboarding page runs after the API key is entered. Progress goes to stderr, the result to
// stdout. --status only prints the flow's current state; --open also opens the management window at the start.
// When the flow finishes, the management window opens on the dashboard (--no-open skips that).

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import type { FlowView } from "../onboarding/types.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { uiUrl } from "../core/endpoints.ts";
import { readSupervisor } from "../serve/runtime.ts";
import { openUiWindow } from "../ui/window/open.ts";
import { launchCommand, type LaunchDeps } from "./launch.ts";
import { setupRequestFromArgs, type SetupDeps } from "./setup.ts";

export interface OnboardDeps extends Pick<SetupDeps, "readStdin"> {
  connect?: (ctx: Ctx) => Promise<EngineClient | null>;
  /** Starts the supervisor when none runs (default: the launcher without a browser unless --open). */
  launch?: (ctx: Ctx, args: ParsedArgs) => Promise<CommandResult>;
  launchDeps?: LaunchDeps;
  progress?: (line: string) => void;
  pollMs?: number;
  timeoutMs?: number;
  /** Opens the management window after the flow is done (default: openUiWindow with its fallbacks). */
  openUrl?: (url: string) => unknown;
}

const ICON: Record<string, string> = { pending: " ", running: ">", done: "v", skipped: "-", failed: "x" };

/** One progress line per step change, e.g. "[ 40%] > Install gbrain: gbrain: download 52%". */
export function progressLine(view: FlowView): string {
  const step = view.steps.find((entry) => entry.id === (view.currentStep ?? view.failedStep)) ?? view.steps.at(-1);
  if (!step) return `[${String(view.pct).padStart(3)}%] ${view.status}`;
  const progress = step.progress ? `${step.progress.phase}${step.progress.pct != null ? ` ${Math.round(step.progress.pct)}%` : ""}` : step.detail;
  return `[${String(view.pct).padStart(3)}%] ${ICON[step.status] ?? "?"} ${step.label}${progress ? `: ${progress}` : ""}`;
}

async function engineFor(ctx: Ctx, args: ParsedArgs, deps: OnboardDeps): Promise<EngineClient> {
  const connect = deps.connect ?? ((c: Ctx) => connectEngine(c));
  const running = await connect(ctx);
  if (running) return running;
  const open = args.flags.open === true;
  const launch = deps.launch ?? ((c: Ctx, a: ParsedArgs) => launchCommand(c, a, { ...deps.launchDeps, openUrl: open ? deps.launchDeps?.openUrl : () => {} }));
  const launched = await launch(ctx, args);
  if (!launched.ok) throw new DockError(launched.code, launched.error?.message ?? "gbrain-dock serve did not start", launched.next ?? undefined);
  const engine = await connect(ctx);
  if (!engine) throw new DockError("launch_failed", "gbrain-dock serve started but its engine API does not answer", "gbrain-dock serve --status");
  return engine;
}

async function call<T>(engine: EngineClient, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<CommandResult<T>> {
  const result = await engine.call<T>(method, path, body, 60_000);
  if (!result.ok && result.code !== "already_running") throw new DockError(result.code, result.error?.message ?? result.code, result.next ?? undefined);
  return result;
}

function flowResult(view: FlowView): CommandResult {
  if (view.status === "needs_api_key") return ok("onboard", "needs_api_key", view, { next: "choose a language model first. No key needed for a local one: gbrain-dock config --set ai.provider=ollama --apply, then gbrain-dock config --set ai.model=<model> --apply (or ai.provider=claude-cli). With a key: gbrain-dock onboard --api-key-file <file> (or --api-key-stdin, or the onboarding page)" });
  if (view.status === "failed") {
    const failed = view.steps.find((step) => step.id === view.failedStep);
    const result = ok("onboard", "failed", view, { apply: true, next: `gbrain-dock onboard --from ${view.failedStep}  (retry), or by hand: ${failed?.manual ?? "gbrain-dock doctor"}` });
    return { ...result, ok: false, error: { code: "step_failed", message: `${failed?.label ?? view.failedStep}: ${failed?.detail ?? "failed"}` } };
  }
  if (view.status === "partial") {
    const off = view.steps.find((step) => step.optional && step.status === "failed");
    return ok("onboard", "partial", view, { apply: true, next: `semantic search is off (keyword search only): gbrain-dock onboard --from ${off?.id ?? "ollama"}  (retry), or by hand: ${off?.manual ?? "gbrain-dock doctor"}` });
  }
  return ok("onboard", view.status, view, { apply: view.status === "done", next: view.status === "done" ? null : "gbrain-dock onboard --status" });
}

/** Done without a language model: search works, summaries and query expansion wait for one (local needs no key). */
const NO_LLM_NOTE = "installed; search works. Summaries need a language model: no key for a local one (gbrain-dock config --set ai.provider=ollama --apply, then ai.model), or store a key (gbrain-dock onboard --api-key-file <file>)";
async function noLlmNote(engine: EngineClient): Promise<string | null> {
  const status = await engine.call<{ llm?: { ready?: boolean } }>("GET", "/status");
  return status.ok && status.data?.llm?.ready === false ? NO_LLM_NOTE : null;
}

/** The finished install flow hands over to the management window. */
async function openDashboard(ctx: Ctx, deps: OnboardDeps): Promise<void> {
  const record = readSupervisor(ctx);
  const url = uiUrl(record && Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort, "");
  await (deps.openUrl ?? ((target: string) => openUiWindow(ctx, target)))(url);
}

export async function onboardCommand(ctx: Ctx, args: ParsedArgs, deps: OnboardDeps = {}): Promise<CommandResult> {
  const request = await setupRequestFromArgs({ ...args, flags: { ...args.flags, install: false } }, deps);
  const engine = await engineFor(ctx, args, deps);
  if (args.flags.status === true) return flowResult((await call<FlowView>(engine, "GET", "/onboarding/flow")).data as FlowView);
  if (request.apiKey) await call(engine, "PUT", "/secrets/api-key", { value: request.apiKey });

  const from = typeof args.flags.from === "string" ? args.flags.from : undefined;
  const started = await call<FlowView>(engine, "POST", "/onboarding/flow/start", { from, trigger: "cli", withoutLlm: true });
  if (started.ok && (started.data as FlowView).status === "needs_api_key") return flowResult(started.data as FlowView);

  const progress = deps.progress ?? ((line: string) => process.stderr.write(`${line}\n`));
  const deadline = Date.now() + (deps.timeoutMs ?? 60 * 60_000);
  let lastLine = "";
  for (;;) {
    const view = (await call<FlowView>(engine, "GET", "/onboarding/flow")).data as FlowView;
    const line = progressLine(view);
    if (line !== lastLine) progress((lastLine = line));
    if (view.status !== "running") {
      if (view.status === "done" && args.flags["no-open"] !== true) await openDashboard(ctx, deps);
      const result = flowResult(view);
      const note = view.status === "done" ? await noLlmNote(engine) : null;
      return note ? { ...result, next: note } : result;
    }
    if (Date.now() > deadline) throw new DockError("onboard_timeout", "the install flow is still running", "gbrain-dock onboard --status");
    await Bun.sleep(deps.pollMs ?? 1000);
  }
}
