// gbrain-dock update [--rollback] [--source <url>] [--apply]
// Without --apply: compare the running version with latest.json and print the plan.
// With --apply and no gbrain-dock serve running: download, verify sha256 and release signature, and swap <installDir>\gbrain-dock.exe (previous kept as gbrain-dock.old.exe).
// With --apply and gbrain-dock serve running: serve does it (waits for the maintenance queue, stops everything, swaps, starts the
// new version like the old one was started, rolls back when it is not healthy) and this command waits for the outcome.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { applyUpdate, planUpdate, type UpdateOptions, type UpdateResult } from "../core/update.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { readUpdateResult, updateJobPath, updateResultPath, type UpdateResultRecord } from "../serve/update-job.ts";

interface Args {
  flags: Record<string, string | boolean>;
}

export interface UpdateCommandDeps {
  /** The running serve's engine client (default: connect through the run files). */
  connect?: (ctx: Ctx) => Promise<EngineClient | null>;
  /** Longest wait for the update to finish (download, queue, restart). */
  waitMs?: number;
  pollMs?: number;
}

const WAIT_MS = 45 * 60_000;

/** The helper's result for the update that started at `startedAt`, once the job is done. */
function finishedResult(ctx: Ctx, startedAt: string): UpdateResultRecord | null {
  const result = readUpdateResult(ctx);
  if (!result || result.startedAt < startedAt || existsSync(updateJobPath(ctx))) return null;
  return result;
}

async function waitForOutcome(ctx: Ctx, client: EngineClient, startedAt: string, deps: UpdateCommandDeps): Promise<UpdateResultRecord> {
  const deadline = Date.now() + (deps.waitMs ?? WAIT_MS);
  let lastError: string | null = null;
  while (Date.now() < deadline) {
    const finished = finishedResult(ctx, startedAt);
    if (finished) return finished;
    try {
      // While serve downloads or waits for the queue it still answers; a failed step is reported by its progress.
      const progress = await client.call<{ phase: string; error: string | null; message: string | null }>("GET", "/update/progress", undefined, 5000);
      if (progress.ok && progress.data?.phase === "failed") throw new DockError("update_failed", progress.data.error ?? progress.data.message ?? "the update failed", "check the log: <stateDir>/logs/gbrain-server.log");
    } catch (e) {
      // A failed step of serve itself ends the wait; anything else means serve is stopping or restarting and the helper's result file tells how it went.
      if (e instanceof DockError) throw e;
      lastError = errorMessage(e);
    }
    await Bun.sleep(deps.pollMs ?? 1000);
  }
  throw new DockError("update_timeout", `the update did not finish in time${lastError ? ` (${lastError})` : ""}`, `check ${updateResultPath(ctx)} and the log: <stateDir>/logs/gbrain-server.log`);
}

export async function updateCommand(ctx: Ctx, args: Args, extra: UpdateOptions & UpdateCommandDeps = {}): Promise<CommandResult> {
  const rollback = args.flags.rollback === true;
  const opts = { ...extra, rollback, source: typeof args.flags.source === "string" ? args.flags.source : extra.source };

  if (!ctx.apply) {
    const plan = await planUpdate(ctx, opts);
    const manual = plan.action === "update" && !plan.selfUpdate.supported;
    const next = manual
      ? `this platform installs updates by hand: download ${plan.selfUpdate.manualUrl}`
      : plan.action === "update"
        ? "gbrain-dock update --apply"
        : plan.action === "rollback"
          ? "gbrain-dock update --rollback --apply"
          : plan.action === "downgrade_refused"
            ? "the feed is older than this build; use gbrain-dock update --rollback --apply to go back one version"
            : null;
    const code = plan.action === "update" || plan.action === "rollback" ? "plan" : plan.action;
    return ok("update", code, plan, { next });
  }

  const client = args.flags.local === true ? null : await (extra.connect ?? ((c: Ctx) => connectEngine(c)))(ctx);
  if (client) {
    // serve takes the address from its own config, never from this request.
    if (opts.source) throw new DockError("source_needs_stopped_serve", "--source cannot be used while gbrain-dock serve runs", "set it with gbrain-dock config --set update.source=<https url> --apply, or stop serve first");
    const startedAt = ctx.now().toISOString();
    const started = await client.call<UpdateResult>("POST", "/update/apply", { rollback });
    if (!started.ok || started.code !== "updating") return started;
    const result = await waitForOutcome(ctx, client, startedAt, extra);
    const logHint = `check the log: ${join(ctx.stateDir, "logs", "gbrain-server.log")}`;
    if (result.outcome === "rolled_back") throw new DockError("update_rolled_back", `gbrain-dock ${result.targetVersion} did not start (${result.error}); gbrain-dock ${result.runningVersion} runs again`, logHint);
    if (result.outcome === "failed") throw new DockError("update_failed", result.error ?? "the update failed", logHint);
    return ok("update", rollback ? "rolled_back" : "applied", { ...result, applied: true, installedVersion: result.runningVersion, restarted: true }, { apply: true });
  }

  const update = await applyUpdate(ctx, opts);
  if (!update.applied) return ok("update", "up_to_date", update);
  const restart = update.runningInstalled || update.queue.state !== "none" ? "restart gbrain-dock serve (or the tray) to run the new version" : null;
  return ok("update", rollback ? "rolled_back" : "applied", update, { apply: true, next: restart });
}
