// gbrain-dock maintenance [--apply]          show the schedule and the last run; --apply starts a full run now
// gbrain-dock ingest [--source s] [--folder path] [--apply]  plan / start importing the changed document folders (then embed)
// gbrain-dock summarize [--apply]            plan / start summarizing captured sessions into worklog pages
// Every run belongs to the running `gbrain-dock serve` (it owns the brain and the queue), so these commands call its engine API.

import { ok, DockError, type CommandResult, type MaintenanceStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";
import { unreadableText } from "../maintenance/folder-read.ts";
import { changedTargets, ingestTargets } from "../maintenance/ingest.ts";

export interface MaintenanceCommandDeps {
  fetch?: FetchLike;
  engine?: EngineClient | null;
}

async function engineOrFail(ctx: Ctx, deps: MaintenanceCommandDeps): Promise<EngineClient> {
  const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
  if (!engine) throw new DockError("not_running", "gbrain-dock serve is not running; maintenance runs inside it (it owns the brain)", "gbrain-dock serve  (or double-click gbrain-dock.exe)");
  return engine;
}

export async function maintenanceCommand(ctx: Ctx, args: ParsedArgs, deps: MaintenanceCommandDeps = {}): Promise<CommandResult> {
  const engine = await engineOrFail(ctx, deps);
  if (!ctx.apply) {
    const status = await engine.call<MaintenanceStatus>("GET", "/maintenance");
    if (!status.ok) return status;
    return ok("maintenance", "status", status.data, { next: status.data?.running ? null : "gbrain-dock maintenance --apply  (run now)" });
  }
  return engine.call("POST", "/maintenance/run", args.flags.steps ? { steps: String(args.flags.steps).split(/[;,]/).map((s) => s.trim()).filter(Boolean) } : {});
}

export async function ingestCommand(ctx: Ctx, args: ParsedArgs, deps: MaintenanceCommandDeps = {}): Promise<CommandResult> {
  const source = typeof args.flags.source === "string" ? args.flags.source : undefined;
  const folder = typeof args.flags.folder === "string" ? args.flags.folder : undefined;
  if (!ctx.apply) {
    const plan = changedTargets(ctx, ingestTargets(ctx.config, { source, folder }));
    const view = (list: { source: string; folder: string; docCount?: number }[]) => list.map((t) => ({ source: t.source, folder: t.folder, docCount: t.docCount }));
    return ok(
      "ingest",
      "plan",
      { changed: view(plan.changed), unchanged: view(plan.unchanged), missing: view(plan.missing), unreadable: plan.unreadable.map((t) => ({ source: t.source, folder: t.folder, reason: unreadableText(t.unreadable) })) },
      { next: `gbrain-dock ingest${source ? ` --source ${source}` : ""}${folder ? ` --folder "${folder}"` : ""} --apply` },
    );
  }
  const engine = await engineOrFail(ctx, deps);
  return engine.call("POST", "/ingest", { ...(source ? { source } : {}), ...(folder ? { folder } : {}) });
}

export async function summarizeCommand(ctx: Ctx, _args: ParsedArgs, deps: MaintenanceCommandDeps = {}): Promise<CommandResult> {
  const engine = await engineOrFail(ctx, deps);
  if (!ctx.apply) {
    const status = await engine.call<MaintenanceStatus>("GET", "/maintenance");
    if (!status.ok) return status;
    return ok("summarize", "plan", status.data?.summarize, { next: "gbrain-dock summarize --apply" });
  }
  return engine.call("POST", "/summarize", {});
}
