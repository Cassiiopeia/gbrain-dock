// Harness view of the engine adapter: status rows with the on/off toggle state, plans and apply.

import { hasDockConnection } from "../harness/choices.ts";
import type { ApplyResult } from "../harness/executor.ts";
import type { OtherBrain } from "../harness/other-brain.ts";
import type { ReplacedOriginal } from "../harness/replaced-entry.ts";
import type { TargetStatus } from "../harness/types.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import type { EngineAdapter, HarnessItem, LegacyNoticeView, PlanView } from "./types.ts";
import { m } from "../core/i18n.ts";

interface HarnessStatusData {
  mcpTokenStored: boolean;
  harnesses: { id: string; label: string; detected: boolean; targets: (TargetStatus & { live?: HarnessItem["live"]; optedOut?: boolean; isNew?: boolean; otherBrain?: OtherBrain | null; canReplaceOwnEntry?: boolean; replacedOriginal?: ReplacedOriginal | null })[] }[];
}

export function mapHarnessStatus(data: HarnessStatusData): HarnessItem[] {
  const items: HarnessItem[] = [];
  for (const harness of data.harnesses) {
    for (const target of harness.targets) {
      items.push({
        target: target.target,
        live: target.live,
        connection: target.connection,
        verification: target.verification,
        findings: target.findings,
        notes: target.notes,
        enabled: !target.optedOut && hasDockConnection(target.findings),
        optedOut: target.optedOut === true,
        isNew: target.isNew === true,
        otherBrain: target.otherBrain ?? null,
        canReplaceOwnEntry: target.canReplaceOwnEntry === true,
        replacedOriginal: target.replacedOriginal ?? null,
      });
    }
  }
  return items;
}

export function pickPlan(plans: PlanView[], harness: string, targetId: string): PlanView {
  const plan = plans.find((candidate) => candidate.harness === harness && candidate.target.id === targetId) ?? null;
  if (!plan) throw new EngineCallError("unknown_target", `no plan for ${harness}/${targetId}`);
  return plan;
}

/** Steps that changed something on disk or ran a command. */
export function countAppliedSteps(results: ApplyResult[]): { applied: number; failed: string[] } {
  let applied = 0;
  const failed: string[] = [];
  for (const result of results) {
    for (const step of result.results) {
      if (step.outcome === "failed") failed.push(`${step.item}${step.detail ? `: ${step.detail}` : ""}`);
      else if (!step.outcome.startsWith("skipped") && step.outcome !== "unchanged" && step.outcome !== "kept_modified") applied++;
    }
  }
  return { applied, failed };
}

export function harnessMethods(calls: EngineCalls): Pick<EngineAdapter, "listHarnesses" | "planHarness" | "applyHarness" | "getLegacyNotice" | "answerLegacyNotice"> {
  return {
    async listHarnesses(refresh) {
      return mapHarnessStatus(await calls.call<HarnessStatusData>("GET", refresh ? "/harness/refresh" : "/harness/live"));
    },

    async planHarness(req) {
      const planned = await calls.call<{ plans: PlanView[] }>("POST", "/harness/plan", { operation: req.operation, harness: req.harness, target: req.targetId });
      return pickPlan(planned.plans, req.harness, req.targetId);
    },

    async applyHarness(req) {
      if (req.confirmed !== true) throw new EngineCallError("not_confirmed", m("engine-harness.01"));
      const applyData = await calls.call<{ results: ApplyResult[] }>("POST", "/harness/apply", { operation: req.operation, harness: req.harness, target: req.targetId });
      const { applied, failed } = countAppliedSteps(applyData.results);
      if (failed.length) throw new EngineCallError("partial", `${m("engine-harness.02")} ${failed.join("; ")}`);
      const items = mapHarnessStatus(await calls.call<HarnessStatusData>("GET", "/harness"));
      const appliedItem = items.find((candidate) => candidate.target.harness === req.harness && candidate.target.id === req.targetId);
      if (!appliedItem) throw new EngineCallError("unknown_target", `no target ${req.harness}/${req.targetId}`);
      return { item: appliedItem, appliedSteps: applied };
    },

    async getLegacyNotice() {
      return calls.call<LegacyNoticeView>("GET", "/harness/legacy-notice");
    },

    async answerLegacyNotice(req) {
      return calls.call<{ failed: string[] }>("POST", "/harness/legacy-notice/answer", req);
    },
  };
}
