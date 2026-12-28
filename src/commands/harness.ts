// gbrain-dock harness [status|apply|remove|replace|restore] [--profile <path>] [--harness h] [--target id] [--apply]
// install is an alias of apply. Without --apply nothing is written: apply/remove print the plan.
// With --apply and a named --profile/--target the user's choice is recorded (apply = on, remove = off); a run over
// every profile skips the profiles the user turned off.
// replace takes over the tool's own gbrain entry (the file is backed up first) and only runs for a named profile the user chose;
// restore (= remove for a profile where the entry was replaced) puts the user's entry back from that backup.

import { recordEvent } from "../core/action-log.ts";
import { liveMcp } from "../harness/live.ts";
import { join, resolve } from "node:path";
import { syncTeamTools } from "../brains/tools.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import { mcpUrl, type Ctx } from "../core/context.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { getSecret } from "../core/secrets.ts";
import { choiceKey, isHarnessConnected, isHarnessOptedOut, normalizeRoot, readHarnessChoices, setHarnessChoice } from "../harness/choices.ts";
import { applyPlan, describePlan, hasPlanWrites, type OfficialRunner } from "../harness/executor.ts";
import { otherBrainOf } from "../harness/other-brain.ts";
import { readReceipt } from "../harness/receipts.ts";
import { HARNESSES, getHarness } from "../harness/registry.ts";
import { replacedOriginalOf } from "../harness/replaced-entry.ts";
import { ITEM_INSTRUCTIONS } from "../harness/shared.ts";
import type { HarnessCtx, HarnessModule, Operation, Plan, Target } from "../harness/types.ts";
import { m } from "../core/i18n.ts";

export interface HarnessArgs {
  probe?: "cached" | "refresh";
  /** "apply" and "install" are the same operation; "restore" is "remove" for a profile whose own entry was replaced. */
  action: "status" | "apply" | "restore" | Operation;
  harness?: string;
  target?: string;
  /** Profile folder (target root), matched case-insensitively whatever the slash style. */
  profile?: string;
  /** Run gbrain's official setup again where gbrain-dock ran it before (after a gbrain update). */
  refreshOfficial?: boolean;
  /** Automatic runs: only profiles already connected through gbrain-dock; never a new connection. */
  onlyConnected?: boolean;
}

type Selection = { module: HarnessModule; targets: Target[] }[];

export async function makeHarnessCtx(ctx: Ctx, gbrain?: GbrainRunner): Promise<HarnessCtx> {
  let token: string | null = null;
  try {
    token = await getSecret(ctx, "mcp-token");
  } catch {
    // no token stored yet (or unreadable): plans skip the MCP entry and say so
    token = null;
  }
  return { ...ctx, mcp: { url: mcpUrl(ctx), token }, gbrain: gbrain ?? makeGbrainRunner(ctx) };
}

/** The messages of the checks gbrain's --json report marks as failed ({ ok: false, message }), joined. */
function failedChecks(report: unknown): string {
  if (!report || typeof report !== "object") return "";
  const messages: string[] = [];
  for (const value of Object.values(report as Record<string, unknown>)) {
    const check = value as { ok?: unknown; message?: unknown } | null;
    if (check && typeof check === "object" && check.ok === false && typeof check.message === "string") messages.push(check.message);
  }
  return messages.join("; ");
}

/** Runs a harness plan's official gbrain step (gbrain setup ...) with the profile's environment. */
export function gbrainOfficialRunner(gbrain: GbrainRunner): OfficialRunner {
  return async (argv, _maintenance, env) => {
    const run = await gbrain.run(argv, { timeoutMs: 120_000, env });
    const label = `gbrain ${argv.slice(0, 2).join(" ")}`;
    if (run.exitCode === 0) return { ok: true, detail: `${label} finished` };
    const reason = failedChecks(run.json) || ((run.stderr || run.stdout).trim().split(/\r?\n/).slice(-1)[0] ?? "");
    return { ok: false, detail: `${label} exited ${run.exitCode}${reason ? `: ${reason}` : ""}` };
  };
}

/** A --profile path as typed: `~` is the home folder, %VAR% expands, and a relative path is taken from the current folder. */
export function resolveProfilePath(ctx: Ctx, profile: string): string {
  const expanded = profile.replace(/%([^%]+)%/g, (whole, name: string) => process.env[name] ?? whole);
  const fromHome = /^~(?=$|[\\/])/.test(expanded) ? join(ctx.home, expanded.slice(1)) : expanded;
  return resolve(fromHome);
}

function isPicked(target: Target, args: HarnessArgs): boolean {
  if (args.profile && normalizeRoot(target.root) !== normalizeRoot(args.profile)) return false;
  if (args.target && target.id !== args.target && target.root.toLowerCase() !== args.target.toLowerCase()) return false;
  return true;
}

function select(hctx: HarnessCtx, args: HarnessArgs): Selection {
  const modules = args.harness ? [getHarness(args.harness)] : HARNESSES;
  if (modules.some((m) => !m)) throw new DockError("unknown_harness", `unknown harness: ${args.harness}`, `one of: ${HARNESSES.map((h) => h.id).join(", ")}`);
  return (modules as HarnessModule[]).map((module) => ({ module, targets: module.detect(hctx).filter((target) => isPicked(target, args)) }));
}

async function statusReport(hctx: HarnessCtx, selected: Selection, probe?: HarnessArgs["probe"]): Promise<CommandResult> {
  const data = readHarnessChoices(hctx.stateDir);
  const harnesses = [];
  for (const { module, targets } of selected) {
    const statuses = [];
    for (const target of targets) {
      const key = choiceKey(target);
      const status = await module.status(hctx, target);
      const otherBrain = otherBrainOf(status.findings, hctx.config.port);
      statuses.push({
        ...status,
        optedOut: data.choices[key]?.enabled === false,
        isNew: !data.seen[key],
        otherBrain,
        // The button to take over the tool's own entry shows only where there is one that leads elsewhere
        canReplaceOwnEntry: module.canReplaceOwnEntry === true && otherBrain !== null,
        replacedOriginal: replacedOriginalOf(readReceipt(hctx.stateDir, module.id, target.root)),
      });
    }
    harnesses.push({ id: module.id, label: module.label, detected: targets.length > 0, targets: statuses });
  }
  if (probe) await Promise.all(harnesses.flatMap(h => h.targets.map(async row => {
    Object.assign(row, { live: await liveMcp(row.findings, probe === "refresh") });
  })));
  return ok("harness status", "status", { mcpTokenStored: hctx.mcp.token !== null, harnesses });
}

function nextCommand(action: Operation, args: HarnessArgs): string {
  const verb = action === "install" ? "apply" : action;
  const profile = args.profile ? ` --profile "${args.profile}"` : "";
  return `gbrain-dock harness ${verb}${profile}${args.harness ? ` --harness ${args.harness}` : ""}${args.target ? ` --target ${args.target}` : ""} --apply`;
}

/** A rules block installed before and gone now was taken out: only the person's own press on that profile writes it again. */
async function leaveTakenOutBlock(hctx: HarnessCtx, module: HarnessModule, target: Target, plan: Plan): Promise<Plan> {
  const isInstalledBefore = readReceipt(hctx.stateDir, module.id, target.root)?.items.some((item) => item.item === ITEM_INSTRUCTIONS);
  if (!isInstalledBefore || !plan.steps.some((step) => step.item === ITEM_INSTRUCTIONS && step.op !== "skip")) return plan;
  const found = (await module.status(hctx, target)).findings.filter((finding) => finding.item === ITEM_INSTRUCTIONS);
  if (!found.length || found.some((finding) => finding.state !== "absent")) return plan;
  return { ...plan, steps: plan.steps.map((step) => (step.item === ITEM_INSTRUCTIONS && step.op !== "skip" ? { op: "skip", item: step.item, path: found[0]!.path, reason: m("harness-plan.takenOut"), summary: m("harness-step.blockLeft") } : step)) };
}

export async function harnessCommand(
  ctx: Ctx,
  args: HarnessArgs,
  deps: { gbrain?: GbrainRunner; runOfficial?: OfficialRunner } = {},
): Promise<CommandResult> {
  const hctx: HarnessCtx = { ...(await makeHarnessCtx(ctx, deps.gbrain)), refreshOfficial: args.refreshOfficial === true };
  if (args.profile) args = { ...args, profile: resolveProfilePath(ctx, args.profile) };
  const selected = select(hctx, args);
  const named = args.profile ?? args.target;
  if (named && selected.every((s) => s.targets.length === 0)) throw new DockError("unknown_target", `no profile matches ${named}`, "gbrain-dock harness status");
  if (args.action === "status") return statusReport(hctx, selected, args.probe);

  const action: Operation = args.action === "remove" || args.action === "restore" ? "remove" : args.action === "replace" ? "replace" : "install";
  // Taking over the tool's own entry is never part of a run over every profile: the user names the profile
  if (action === "replace" && !named) throw new DockError("bad_arguments", "replace changes a tool's own gbrain entry, so it needs the profile you chose", 'gbrain-dock harness replace --profile "<path>" --harness <id>');
  // A run over every profile leaves out the ones the user turned off; naming a profile is the user's own choice.
  const isBulkInstall = action === "install" && !named;
  const optedOut: string[] = [];
  const plans = [];
  for (const { module, targets } of selected) {
    for (const target of targets) {
      if (isBulkInstall && isHarnessOptedOut(ctx.stateDir, target)) {
        optedOut.push(`${module.id}:${target.id}`);
        continue;
      }
      if (isBulkInstall && args.onlyConnected && !isHarnessConnected(ctx.stateDir, target)) continue;
      if (action === "replace" && !module.canReplaceOwnEntry) throw new DockError("replace_unsupported", `${module.label}: gbrain-dock does not replace this tool's own gbrain entry`, `remove the gbrain entry from ${target.root} by hand, then turn the tool on here`);
      if (args.action === "restore" && !replacedOriginalOf(readReceipt(ctx.stateDir, module.id, target.root))) throw new DockError("nothing_to_restore", `${target.label}: gbrain-dock has not replaced an entry of yours here`, "gbrain-dock harness status");
      const plan = await module.plan(hctx, target, action);
      plans.push(isBulkInstall ? await leaveTakenOutBlock(hctx, module, target, plan) : plan);
    }
  }
  const pending = plans.filter(hasPlanWrites);
  const command = `harness ${args.action}`;

  if (!ctx.apply) {
    return ok(command, pending.length ? "plan" : "up_to_date", { plans: plans.map(describePlan), optedOut }, { next: pending.length ? nextCommand(action, args) : null });
  }
  const results = [];
  const runOfficial = deps.runOfficial ?? gbrainOfficialRunner(hctx.gbrain);
  for (const plan of pending) {
    const applied = await applyPlan(hctx, plan, runOfficial);
    const failedSteps = applied.results.filter((step) => step.outcome === "failed").length;
    recordEvent(ctx, "harness", `${args.action} harness=${plan.harness} target=${plan.target.id} failed=${failedSteps}`);
    results.push(applied);
  }
  // A profile connected just now also gets the team brains that are offered to the AI tools.
  if (action !== "remove") await syncTeamTools(ctx);
  // Only a named profile records a choice; a bulk remove must not turn every profile off.
  if (named) for (const plan of plans) setHarnessChoice(ctx, plan.target, action !== "remove");
  const failed = results.some((r) => r.results.some((s) => s.outcome === "failed"));
  return ok(command, failed ? "partial" : "applied", { results, optedOut }, { apply: true, next: "restart the changed agent sessions so they load the new configuration" });
}
