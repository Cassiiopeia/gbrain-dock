// gbrain-dock brain restore --from <folder> [--apply]
// Puts an existing brain folder in place of the one gbrain-dock uses (migration from another setup, or a backup), then
// reconnects the AI tools with the new token. With gbrain-dock serve running, the engine does it as a maintenance job.

import { refuseWhileRepairOpen } from "../core/pending-restore.ts";
import { countCopyPages, countPagesInPlace } from "../backup/open-copy.ts";
import { m } from "../core/i18n.ts";
import { endOrphanGbrainRuns } from "../serve/orphan-runs.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { planBrainRestore, restoreBrain } from "../core/brain-restore.ts";
import { finishJournal, recoverMoveBack, writeJournal } from "../database/move-back-journal.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { probeHealth, type FetchLike } from "../serve/probes.ts";
import { harnessCommand } from "./harness.ts";
import { issueMcpToken } from "./setup-brain.ts";

export interface BrainCommandDeps {
  fetch?: FetchLike;
  engine?: EngineClient | null;
  gbrain?: GbrainRunner;
}

/** The restore itself plus the harness re-render; shared by the CLI (no serve) and the engine job. */
export async function runBrainRestore(ctx: Ctx, from: string, gbrain: GbrainRunner): Promise<string[]> {
  if (!gbrain.locate()) throw new DockError("gbrain_missing", "gbrain is not installed", "gbrain-dock onboard");
  await endOrphanGbrainRuns(ctx);
  // A restore or move left unfinished is undone first: a new journal would forget where the old brain is
  refuseWhileRepairOpen(ctx);
  await recoverMoveBack(ctx);
  const plan = planBrainRestore(ctx, from);
  // Counted before anything moves: what comes back must hold the same pages
  const expected = await countCopyPages(ctx, plan.from, makeGbrainRunner);
  // Without the number there is nothing to compare the moved brain with: stop while nothing has moved
  if (expected === null) throw new DockError("internal", m("brain.restore.notCounted", { from: plan.from }));
  const checkThenIssueToken = async (restoredCtx: Ctx, runner: GbrainRunner) => {
    // Before the token: a restore that is refused must not replace the stored one
    const found = await countPagesInPlace(runner);
    if (found !== expected) throw new DockError("internal", m("brain.restore.countMismatch", { expected: String(expected), found: String(found ?? "?") }));
    await issueMcpToken(restoredCtx, runner);
  };
  // The journal of the move back: a failure or a power cut puts the brain in use back
  writeJournal(ctx, { pid: process.pid, brainDir: plan.target, asideDir: plan.setAside ?? "", marks: [], isNewFolder: !plan.setAside });
  try {
    const steps = await restoreBrain(ctx, plan, gbrain, checkThenIssueToken);
    if (expected === 0) steps.push(m("brain.restore.emptyCopy"));
    finishJournal(ctx);
    return steps;
  } catch (error) {
    // The old brain goes back before the error is passed on
    await recoverMoveBack(ctx);
    throw error;
  }
}

const applyConnectedHarnesses = (ctx: Ctx) => harnessCommand({ ...ctx, apply: true }, { action: "apply", onlyConnected: true });

/** For callers that owe the tools a new token: a tool left behind is a failure. */
export async function requireHarnessReconnected(ctx: Ctx): Promise<void> {
  const result = await applyConnectedHarnesses(ctx);
  if (!result.ok || result.code === "partial") throw new Error(result.error?.message ?? "an AI tool's settings could not be updated");
}

export async function reconnectHarness(ctx: Ctx): Promise<string> {
  const result = await applyConnectedHarnesses(ctx);
  return result.ok ? `AI tools: ${result.code}` : `AI tools: ${result.error?.message ?? result.code}`;
}

export async function brainCommand(ctx: Ctx, args: ParsedArgs, deps: BrainCommandDeps = {}): Promise<CommandResult> {
  const action = args.positionals[0] ?? "";
  if (action !== "restore") throw new DockError("bad_arguments", `unknown brain action: ${action || "(none)"}`, "gbrain-dock brain restore --from <brain folder> [--apply]");
  const from = typeof args.flags.from === "string" ? args.flags.from : null;
  if (!from) throw new DockError("bad_arguments", "--from <brain folder> is required", "gbrain-dock brain restore --from <brain folder> [--apply]");
  const plan = planBrainRestore(ctx, from);
  if (!ctx.apply) return ok("brain restore", "plan", plan, { next: `gbrain-dock brain restore --from "${plan.from}" --apply` });
  const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
  if (engine) return engine.call("POST", "/brain/restore", { from: plan.from }, 30 * 60_000);
  const health = await probeHealth(ctx.config.port, { fetch: deps.fetch, host: ctx.config.bind });
  if (health.answered) throw new DockError("server_running", `a gbrain server on port ${ctx.config.port} holds the brain and is not supervised by gbrain-dock serve`, "stop it, then run this again");
  const steps = await runBrainRestore(ctx, plan.from, deps.gbrain ?? makeGbrainRunner(ctx));
  steps.push(await reconnectHarness(ctx));
  return ok("brain restore", "applied", { ...plan, steps }, { apply: true, next: "gbrain-dock serve  (or double-click gbrain-dock.exe)" });
}
