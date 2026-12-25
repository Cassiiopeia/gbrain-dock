// Applies harness plans: each existing file is backed up before its first change; gbrain-dock overwrites or removes only what
// its receipt records and still matches; anything gbrain-dock did not write is left as is; invalid JSON is never rewritten.

import { m } from "../core/i18n.ts";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { backupFile, sha256, stamp } from "../core/fsutil.ts";
import { redactValue } from "../core/redact.ts";
import { VERSION } from "../version.ts";
import { applyStep, stepResult, type OfficialRunner, type StepResult, type StepRun } from "./executor-steps.ts";
import { isSameItem } from "./receipt-items.ts";
import { deleteReceipt, readReceipt, writeReceipt, type Receipt, type ReceiptItem } from "./receipts.ts";
import type { HarnessCtx, Plan, Step, Target } from "./types.ts";
import { errorMessage } from "../core/errors.ts";

export type { OfficialRunner, StepOutcome, StepResult } from "./executor-steps.ts";
export { blockState, fileState, findBlockItem, findFileItem, findJsonItem, jsonState } from "./receipt-items.ts";

export interface ApplyResult {
  harness: string;
  target: string;
  results: StepResult[];
  backupDir: string | null;
  receipt: string | null;
}

/** Plan without file contents or secret values: safe to print. */
export function describePlan(plan: Plan) {
  return {
    harness: plan.harness,
    target: { id: plan.target.id, label: plan.target.label, root: plan.target.root },
    operation: plan.operation,
    warnings: plan.warnings,
    steps: plan.steps.map((step) => {
      const base: Record<string, unknown> = { op: step.op, item: step.item, summary: step.summary };
      if ("path" in step && step.path) base.path = step.path;
      if (step.op === "file_write") Object.assign(base, { bytes: Buffer.byteLength(step.content), sha256: sha256(step.content) });
      if (step.op === "json_set" || step.op === "json_replace") Object.assign(base, { pointer: step.pointer, value: redactValue(step.value) });
      if (step.op === "json_remove") base.pointer = step.pointer;
      if (step.op === "block_upsert") Object.assign(base, { id: step.id, lines: step.body.split("\n").length });
      if (step.op === "run") Object.assign(base, { argv: step.argv, maintenance: step.maintenance, env: step.env });
      if (step.op === "skip") Object.assign(base, { reason: step.reason, isAlreadyInPlace: step.isAlreadyInPlace, isRefused: "isRefused" in step ? step.isRefused : undefined });
      return base;
    }),
  };
}

/** True when applying the plan would change something. */
export function hasPlanWrites(plan: Plan): boolean {
  return plan.steps.some((step) => step.op !== "skip");
}

/** Remove steps for everything the receipt records; the executor re-checks each one before acting. */
export function planRemoveFromReceipt(ctx: HarnessCtx, target: Target): Plan {
  const receipt = readReceipt(ctx.stateDir, target.harness, target.root);
  const steps: Step[] = [];
  for (const record of receipt?.items ?? []) {
    if (record.kind === "file") steps.push({ op: "file_remove", path: record.path, item: record.item, summary: record.adopted ? m("harness-step.restoreFile") : m("harness-step.deleteFile") });
    else if (record.kind === "json") steps.push({ op: "json_remove", path: record.path, pointer: record.pointer, jsonc: record.jsonc, item: record.item, summary: record.replaced ? m("harness-step.putBack") : record.previous !== undefined ? m("harness-step.restorePrevious") : m("harness-step.removeAdded") });
    else if (record.kind === "block") steps.push({ op: "block_remove", path: record.path, id: record.id, style: record.style, item: record.item, summary: record.adopted ? m("harness-step.restoreSection") : m("harness-step.removeBlock") });
    else if (record.kind === "official" && record.undoArgv) steps.push({ op: "run", argv: record.undoArgv, maintenance: false, env: record.env, item: record.item, summary: m("harness-step.undoOfficial") });
  }
  return { harness: target.harness, target, operation: "remove", steps, warnings: receipt ? [] : ["no receipt: gbrain-dock has not written anything here"] };
}

function loadReceipt(ctx: HarnessCtx, target: Target): Receipt {
  return (
    readReceipt(ctx.stateDir, target.harness, target.root) ?? {
      schema: 1,
      harness: target.harness,
      target: target.id,
      root: target.root,
      dockVersion: VERSION,
      writtenAt: ctx.now().toISOString(),
      backupDir: null,
      items: [],
    }
  );
}

/** Step context for one run; backups go to one fresh folder, each file at most once. */
function createStepRun(plan: Plan, receipt: Receipt, backupRoot: string, backedUp: Map<string, string | null>, runOfficial?: OfficialRunner): StepRun {
  return {
    plan,
    receipt,
    runOfficial,
    backup(path) {
      const key = path.toLowerCase();
      if (!backedUp.has(key)) backedUp.set(key, backupFile(path, backupRoot));
      return backedUp.get(key) ?? null;
    },
    upsertItem(item: ReceiptItem) {
      const index = receipt.items.findIndex((i) => isSameItem(i, item));
      if (index >= 0) receipt.items[index] = item;
      else receipt.items.push(item);
    },
    dropItem(item: ReceiptItem) {
      receipt.items = receipt.items.filter((i) => !isSameItem(i, item));
    },
  };
}

export async function applyPlan(ctx: HarnessCtx, plan: Plan, runOfficial?: OfficialRunner): Promise<ApplyResult> {
  const { target } = plan;
  const receipt = loadReceipt(ctx, target);
  const backupRoot = uniqueDir(join(ctx.stateDir, "backups", stamp(ctx.now()), target.harness, target.id.replace(/[^A-Za-z0-9._-]+/g, "_")));
  const backedUp = new Map<string, string | null>();
  const run = createStepRun(plan, receipt, backupRoot, backedUp, runOfficial);

  const results: StepResult[] = [];
  for (const step of plan.steps) {
    try {
      results.push(await applyStep(step, run));
    } catch (e) {
      // One failing step is reported as failed and does not stop the remaining steps.
      results.push(stepResult(step, "failed", errorMessage(e)));
    }
  }

  receipt.writtenAt = ctx.now().toISOString();
  receipt.dockVersion = VERSION;
  const usedBackup = [...backedUp.values()].some(Boolean);
  if (usedBackup) receipt.backupDir = backupRoot;
  let receiptFile: string | null = null;
  if (receipt.items.length) receiptFile = writeReceipt(ctx.stateDir, receipt);
  else deleteReceipt(ctx.stateDir, target.harness, target.root);
  return { harness: target.harness, target: target.id, results, backupDir: usedBackup ? backupRoot : null, receipt: receiptFile };
}

/** A backup folder no earlier run used (two runs in the same second get -2, -3, ...). */
function uniqueDir(base: string): string {
  let dir = base;
  for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`;
  return dir;
}

