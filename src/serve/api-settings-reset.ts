// Engine API routes of "Reset settings to defaults": the preview, the reset of the picked keys and the restore.

import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { resetSettings, restoreSettings, settingsResetView } from "../core/settings-reset.ts";
import { body, type RouteHandler } from "./api-system.ts";

export function settingsResetRoutes(deps: { requestCtx: (apply: boolean) => Ctx; afterChange: () => void }): Record<string, RouteHandler> {
  return {
    "GET /settings/reset": async () => ok("settings", "status", settingsResetView(deps.requestCtx(false))),
    "POST /settings/reset": async (req) => {
      const request = await body<{ keys?: unknown }>(req);
      const result = resetSettings(deps.requestCtx(true), request.keys);
      deps.afterChange();
      return ok("settings", "applied", result, { apply: true });
    },
    "POST /settings/reset/restore": async () => {
      const result = restoreSettings(deps.requestCtx(true));
      deps.afterChange();
      return ok("settings", "applied", result, { apply: true });
    },
  };
}
