// /brain-repair: what was found about a copied brain still writing into the old folder, and the two things a person can
// press: repair it, or put it back when a failed repair could not do that by itself.

import { startAction } from "../core/action-log.ts";
import { DockError, ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { countRepair, isRepairable } from "../onboarding/brain-repair-find.ts";
import { readRepair, writeRepair, type RepairCheck, type RepairRecord } from "../onboarding/brain-repair-record.ts";
import { endUnfinished, runRepair } from "../onboarding/brain-repair-run.ts";
import { withRepairNotice } from "./maintenance-notice.ts";
import type { RouteHandler } from "./api-system.ts";

interface BrainRepairRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  runJob: <T>(label: string, run: () => Promise<T>) => Promise<T>;
}

export function brainRepairRoutes(deps: BrainRepairRouteDeps): Record<string, RouteHandler> {
  let isBusy = false;
  let check: RepairCheck | null = null;

  const refuseOtherBrain = (ctx: Ctx) => {
    if (!isRepairable(ctx)) throw new DockError("bad_request", m("brainRepair.error.notLocal"));
  };

  /** After the first press: what a repair would copy and keep. The server is up again as soon as it is read. */
  const count = () => {
    const ctx = deps.requestCtx(true);
    const record = readRepair(ctx);
    refuseOtherBrain(ctx);
    if (isBusy || check?.isCounting || !record?.sources || !["found", "failed"].includes(record.phase)) throw new DockError("bad_request", m("brainRepair.error.notNow"));
    check = { isCounting: true };
    const job = startAction(ctx, "brain.repair-count", {});
    void deps
      .runJob("check what a repair of the copied brain would do", () => withRepairNotice(() => countRepair(ctx, makeGbrainRunner(ctx), record.sources!, record.goneFrom !== undefined)))
      .then((found) => {
        check = { isCounting: false, ...found };
        job.done();
      })
      .catch((error: unknown) => {
        check = { isCounting: false, reason: error instanceof Error ? error.message : String(error) };
        job.fail(error);
      });
    return ok("brain-repair", "checking", { started: true }, { apply: true });
  };

  const start = (phases: RepairRecord["phase"][], label: string, task: (ctx: Ctx) => Promise<RepairRecord>) => {
    const ctx = deps.requestCtx(true);
    const record = readRepair(ctx);
    // Putting back has its own check: it must be able to say why in the record
    if (!record?.isChanging) refuseOtherBrain(ctx);
    if (isBusy || check?.isCounting || !record || !phases.includes(record.phase)) throw new DockError("bad_request", m("brainRepair.error.notNow"));
    isBusy = true;
    check = null;
    // Shown as running while it waits behind other maintenance; nothing is changed yet
    writeRepair(ctx, { ...record, phase: "running", step: "backup" });
    const job = startAction(ctx, "brain.repair", { sources: record.sources?.map((source) => source.id).join(", ") ?? "" });
    void deps
      .runJob(label, () => withRepairNotice(() => task(ctx)))
      .then((ended) => (ended.phase === "done" ? job.done() : job.fail(new Error(ended.reason))))
      .catch((error: unknown) => job.fail(error))
      .finally(() => (isBusy = false));
    return ok("brain-repair", "started", { started: true }, { apply: true });
  };

  return {
    "GET /brain-repair": async () => {
      const ctx = deps.requestCtx(false);
      const record = readRepair(ctx);
      // Dock may have been pointed at another brain since it was found
      return ok("brain-repair", "status", record && (record.isChanging || isRepairable(ctx)) ? { ...record, check } : { phase: "none" });
    },
    "POST /brain-repair/check": async () => count(),
    "POST /brain-repair/cancel": async () => {
      if (check && !check.isCounting) check = null;
      return ok("brain-repair", "cancelled", { cancelled: true }, { apply: true });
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
