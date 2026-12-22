// Engine API routes of the settings screen's uninstall: the choices to show, and the start of the removal after the
// product name was typed. Both need the UI token like every route; the name and the choices are checked here again.

import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import { isUninstallConfirmed, parseUninstallChoices, startUninstall, UNINSTALL_CONFIRM_NAME, uninstallOptions } from "../core/uninstall-launch.ts";
import { createSizeMeter } from "../core/size-meter.ts";
import { buildUninstallPlan } from "../uninstall/plan.ts";
import { body, type RouteHandler } from "./api-system.ts";

export function uninstallRoutes(deps: { requestCtx: (apply: boolean) => Ctx }): Record<string, RouteHandler> {
  const sizes = createSizeMeter();
  return {
    // Answers at once: sizes still being measured are marked pending and the window asks again
    "GET /uninstall/options": async () => ok("uninstall", "options", { confirmName: UNINSTALL_CONFIRM_NAME, options: await uninstallOptions(deps.requestCtx(false), sizes.read) }),
    "POST /uninstall/sizes/stop": async () => {
      sizes.stop();
      return ok("uninstall", "applied", { stopped: true }, { apply: true });
    },
    // What a run with these choices deletes and keeps (with reasons) and the backup it needs; reads only
    "POST /uninstall/plan": async (req) => {
      const request = await body<{ choices?: unknown }>(req);
      return ok("uninstall", "plan", await buildUninstallPlan(deps.requestCtx(false), parseUninstallChoices(request.choices), { sizeOf: sizes.read }));
    },
    "POST /uninstall/run": async (req) => {
      const request = await body<{ confirm?: unknown; choices?: unknown }>(req);
      if (!isUninstallConfirmed(request.confirm)) throw new DockError("bad_request", `confirm must be ${UNINSTALL_CONFIRM_NAME}`);
      await startUninstall(deps.requestCtx(true), parseUninstallChoices(request.choices));
      return ok("uninstall", "started", { started: true }, { apply: true });
    },
  };
}
