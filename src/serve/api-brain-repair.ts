// /brain-repair: what was found about a copied brain still writing into the old folder, and the two things a person can
// press: repair it, or put it back when a failed repair could not do that by itself.

import { startAction } from "../core/action-log.ts";
import { DockError, ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { countRepair, isRepairable } from "../onboarding/brain-repair-find.ts";
import { readRepair, writeRepair, type RepairRecord } from "../onboarding/brain-repair-record.ts";
import { endUnfinished, runRepair } from "../onboarding/brain-repair-run.ts";
import type { RouteHandler } from "./api-system.ts";

interface BrainRepairRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  runJob: <T>(label: string, run: () => Promise<T>) => Promise<T>;
}

export function brainRepairRoutes(deps: BrainRepairRouteDeps): Record<string, RouteHandler> {
  let isBusy = false;
  let isCounting = false;

  /** What a repair would copy and keep, read once, the first time someone looks at the card. */
  const count = () => {
    const ctx = deps.requestCtx(true);
    isCounting = true;
    const job = startAction(ctx, "brain.repair-count", {});
    const write = (change: Partial<RepairRecord>) => {
      const record = readRepair(ctx);
      if (record?.phase === "found") writeRepair(ctx, { ...record, ...change });
    };
    void deps
      .runJob("count what a repair of the copied brain would do", () => countRepair(ctx, makeGbrainRunner(ctx), readRepair(ctx)!.sources!))
      .then((counts) => {
        write({ counts });
        job.done();
      })
      .catch((error: unknown) => {
        // The repair can still be pressed: it reads everything again itself
        write({ reason: error instanceof Error ? error.message : String(error) });
        job.fail(error);
      })
      .finally(() => (isCounting = false));
  };

  const start = (phases: RepairRecord["phase"][], label: string, task: (ctx: Ctx) => Promise<RepairRecord>) => {
    const ctx = deps.requestCtx(true);
    const record = readRepair(ctx);
    if (isBusy || isCounting || !record || !phases.includes(record.phase)) throw new DockError("bad_request", m("brainRepair.error.notNow"));
    isBusy = true;
    // Shown as running while it waits behind other maintenance; nothing is changed yet
    writeRepair(ctx, { ...record, phase: "running", step: "backup" });
    const job = startAction(ctx, "brain.repair", { sources: record.sources?.map((source) => source.id).join(", ") ?? "" });
    void deps
      .runJob(label, () => task(ctx))
      .then((ended) => (ended.phase === "done" ? job.done() : job.fail(new Error(ended.reason))))
      .catch((error: unknown) => job.fail(error))
      .finally(() => (isBusy = false));
    return ok("brain-repair", "started", { started: true }, { apply: true });
  };

  return {
    "GET /brain-repair": async () => {
      const ctx = deps.requestCtx(false);
      const record = readRepair(ctx);
      if (record?.phase === "found" && !record.counts && !record.reason && !isCounting && isRepairable(ctx)) count();
      // Dock may have been pointed at another brain since it was found
      return ok("brain-repair", "status", record && (record.isChanging || isRepairable(ctx)) ? record : { phase: "none" });
    },
    "POST /brain-repair/run": async () => start(["found", "failed"], "repair the copied brain", (ctx) => runRepair(ctx, { runner: makeGbrainRunner })),
    "POST /brain-repair/put-back": async () => start(["putBackFailed"], "put the brain back", (ctx) => endUnfinished(ctx, { runner: makeGbrainRunner }, readRepair(ctx)!.reason?.split(" · ")[0] ?? "")),
    "POST /brain-repair/dismiss": async () => {
      const ctx = deps.requestCtx(true);
      const record = readRepair(ctx);
      if (record?.phase === "done") writeRepair(ctx, { ...record, isDismissed: true });
      return ok("brain-repair", "dismissed", { dismissed: true }, { apply: true });
    },
  };
}
