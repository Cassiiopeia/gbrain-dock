// Keeps the managed omp and pi files (MCP entry, gbrain-memory.ts extension, AGENTS.md rules block) at the version of the
// running gbrain-dock. `gbrain-dock serve` runs it once at start: it applies the omp and pi harnesses, which only rewrites what gbrain-dock wrote
// and nobody edited. Hand-edited files, foreign entries, profiles the user turned off and other extensions (orca-*.ts)
// are left as they are, and the receipts and backups are the ones `gbrain-dock harness apply` makes. Claude Code, Codex, Antigravity and
// Cursor are not touched. The version and the render hash of the last run are kept in <stateDir>/harness-sync.json.

import { join } from "node:path";
import type { CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, sha256, writeJsonAtomic } from "../core/fsutil.ts";
import { harnessCommand, type HarnessArgs } from "../commands/harness.ts";
import { renderExtension } from "../harness/omp-render.ts";
import { VERSION } from "../version.ts";

const SYNCED_HARNESSES = ["omp", "pi"] as const;

export interface HarnessSyncDeps {
  /** Runs one harness apply (tests stub it). */
  apply?: (ctx: Ctx, args: HarnessArgs) => Promise<CommandResult>;
  /** `level` is given when the words of the line, which are translated, cannot say it. */
  log: (line: string, level?: "ERROR") => void;
  version?: string;
}

interface SyncState {
  schema: 1;
  appVersion: string;
  /** Hash of the extensions this gbrain-dock renders from the current config. */
  renderHash: string;
  at: string;
}

export function harnessSyncPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "harness-sync.json");
}

function renderHash(ctx: Ctx): string {
  return sha256(renderExtension("omp", ctx.config, ctx.stateDir) + renderExtension("pi", ctx.config, ctx.stateDir)).slice(0, 16);
}

/** True when the omp and pi files rendered from this config differ from what the last sync wrote: a setting changed and the files still hold the old one. */
export function hasHarnessRenderChanged(ctx: Ctx): boolean {
  const previous = readJsonObject(harnessSyncPath(ctx));
  const last = previous.state === "ok" ? (previous.value as Partial<SyncState>) : {};
  return last.renderHash !== renderHash(ctx);
}

interface PlanReport {
  plans?: { target: { id: string }; steps: { op: string; item: string; reason?: string; isAlreadyInPlace?: boolean; isRefused?: boolean }[] }[];
}

interface ApplyReport {
  results?: { harness: string; target: string; results: { outcome: string; item?: string; detail?: string }[] }[];
}

const CHANGED = new Set(["written", "updated", "removed", "restored"]);

let syncInFlight: Promise<void> = Promise.resolve();

/** Runs a sync after the one that is going (a setting changed during a sync is applied right after it, never at the same time). */
export function syncManagedHarnessesInOrder(ctx: Ctx, deps: HarnessSyncDeps): Promise<void> {
  syncInFlight = syncInFlight.then(() => syncManagedHarnesses(ctx, deps));
  return syncInFlight;
}

/** Applies omp and pi once and logs one `[harness]` line per profile that changed or kept something back. Never throws. */
export async function syncManagedHarnesses(ctx: Ctx, deps: HarnessSyncDeps): Promise<void> {
  const version = deps.version ?? VERSION;
  const apply = deps.apply ?? ((c, args) => harnessCommand(c, args));
  const previous = readJsonObject(harnessSyncPath(ctx));
  const last = previous.state === "ok" ? (previous.value as Partial<SyncState> & { sgbVersion?: string }) : {};
  const hash = renderHash(ctx);
  // State files written before the key was renamed hold the version under sgbVersion.
  const lastVersion = last.appVersion ?? last.sgbVersion;
  const reason = lastVersion && lastVersion !== version ? `gbrain-dock ${lastVersion} -> ${version}` : last.renderHash !== hash ? "settings or templates changed" : "start check";
  let touched = 0;
  let failed = false;
  for (const harness of SYNCED_HARNESSES) {
    try {
      // What the apply will leave alone (hand edits, foreign entries): said once per start so a stale file is not silent.
      const preview = await apply({ ...ctx, apply: false }, { action: "apply", harness, onlyConnected: true });
      for (const plan of (preview.data as PlanReport).plans ?? []) {
        const left = plan.steps.filter((step) => step.op === "skip" && step.reason && !step.isAlreadyInPlace);
        if (!left.length) continue;
        touched += 1;
        deps.log(`${harness}:${plan.target.id}: ${left.map((step) => `${step.item} kept (${step.reason})`).join(", ")}`, left.some((step) => step.isRefused) ? "ERROR" : undefined);
      }
      const result = await apply({ ...ctx, apply: true }, { action: "apply", harness, onlyConnected: true });
      for (const entry of (result.data as ApplyReport).results ?? []) {
        const changed = entry.results.filter((step) => CHANGED.has(step.outcome)).map((step) => `${step.item} ${step.outcome}`);
        const failures = entry.results.filter((step) => step.outcome === "failed").map((step) => `${step.item} failed: ${step.detail ?? ""}`);
        if (failures.length) failed = true;
        const parts = [...changed, ...failures];
        if (!parts.length) continue;
        touched += 1;
        deps.log(`${entry.harness}:${entry.target} (${reason}): ${parts.join(", ")}`);
      }
    } catch (e) {
      // One harness failing must not stop the other, nor the server start: the next start or repair tries again.
      failed = true;
      deps.log(`${harness}: apply failed: ${errorMessage(e)}`);
    }
  }
  if (!touched && !failed) deps.log(`omp/pi managed files already current (gbrain-dock ${version})`);
  if (failed) return;
  try {
    writeJsonAtomic(harnessSyncPath(ctx), { schema: 1, appVersion: version, renderHash: hash, at: ctx.now().toISOString() } satisfies SyncState);
  } catch (e) {
    // The state file is only a record: a failed write costs nothing but the next start logging its reason again.
    deps.log(`could not record the sync state: ${errorMessage(e)}`);
  }
}
