// Engine API routes of the screen about the gbrain already on this PC: what was found, and the answer (use as is, start separate, later).
// Nothing changes before POST /existing-gbrain/choose; copying the brain goes through /brain-import/*.

import { mkdirSync } from "node:fs";
import { applyConfigPatch } from "../commands/config.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok } from "../core/contract.ts";
import { chooseFolderBrain } from "../core/database-address.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { findExistingGbrain, type ExistingGbrainProbes } from "../onboarding/existing-gbrain.ts";
import { isExistingGbrainJob, saveExistingGbrainChoice, type ExistingGbrainJob } from "../onboarding/existing-gbrain-choice.ts";
import { existingGbrainJobPolicy, isUsersOwnGbrain } from "../onboarding/existing-gbrain-hold.ts";
import { listProcessCommandLines } from "./proc.ts";
import { body, type RouteHandler } from "./api-system.ts";

export interface ExistingGbrainRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** Starts or stops gbrain-dock's jobs by the answer just saved (absent: no jobs run in this process). */
  applyJobPolicy?: () => void;
  /** Restarts the gbrain server on the brain folder as saved now (queued, not awaited). */
  restartServer: () => void;
  probes?: ExistingGbrainProbes;
}

interface ChooseRequest {
  choice?: unknown;
  jobs?: unknown;
}

const NO_OWN_GBRAIN_MESSAGE = "there is no gbrain of your own on this PC to decide about";

/** Jobs named in the request; an unknown name is refused instead of ignored. */
function jobsOf(value: unknown): ExistingGbrainJob[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isExistingGbrainJob)) throw new DockError("bad_request", "jobs must be a list of job names");
  return value;
}

/** use-as-is keeps the user's brain as it is; the gbrain Update is refused for it (state shown to the UI too). */
export function refuseUpdateOfUsersGbrain(ctx: Ctx): void {
  if (existingGbrainJobPolicy(ctx).isUpdateBlocked) throw new DockError("gbrain_not_managed", "this gbrain was installed by you; gbrain-dock does not update it", "choose another option on the existing gbrain screen first");
}

/** The update state with whether Update is blocked (the user's own gbrain, kept as is): the card shows a note instead of the buttons. */
export function withUpdateBlock<State extends object>(ctx: Ctx, state: State): State & { isUpdateBlocked: boolean } {
  return { ...state, isUpdateBlocked: existingGbrainJobPolicy(ctx).isUpdateBlocked };
}

export function existingGbrainRoutes(deps: ExistingGbrainRouteDeps): Record<string, RouteHandler> {
  const probes = deps.probes ?? { listProcesses: listProcessCommandLines };
  return {
    "POST /database-address/use-folder": async () => {
      if (!chooseFolderBrain(deps.requestCtx(true).stateDir)) throw new DockError("not_applicable", "gbrain is not waiting for a choice about a database");
      deps.restartServer();
      return ok("database-address", "chosen", { chosen: true });
    },
    "GET /existing-gbrain": async () => ok("existing-gbrain", "status", await findExistingGbrain(deps.requestCtx(false), probes)),
    "POST /existing-gbrain/choose": async (req) => {
      const request = await body<ChooseRequest>(req);
      const ctx = deps.requestCtx(true);
      if (request.choice !== "use-as-is" && request.choice !== "later" && request.choice !== "separate") throw new DockError("bad_request", "choice must be use-as-is, later or separate");
      if (!isUsersOwnGbrain(ctx)) throw new DockError("not_applicable", NO_OWN_GBRAIN_MESSAGE);
      // A new brain of gbrain-dock's own, in its own folder: the user's folder, port and tool entries are not touched
      if (request.choice === "separate") {
        mkdirSync(dockBrainHome(ctx), { recursive: true });
        applyConfigPatch(ctx, { paths: { gbrainHome: dockBrainHome(ctx) } });
        deps.restartServer();
      } else saveExistingGbrainChoice(ctx, request.choice, request.choice === "use-as-is" ? jobsOf(request.jobs) : []);
      deps.applyJobPolicy?.();
      return ok("existing-gbrain", "applied", await findExistingGbrain(deps.requestCtx(false), probes), { apply: true });
    },
  };
}
