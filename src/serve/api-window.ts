// Engine API route of the dashboard's "open in app window": runs the window launcher again, WebView2 only, so a click in
// the browser never opens one more browser window.

import { ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { uiUrl } from "../core/endpoints.ts";
import type { AppLog } from "../core/app-log.ts";
import { openUiWindow, type OpenResult } from "../ui/window/open.ts";
import type { RouteHandler } from "./api-system.ts";

export interface WindowRouteDeps {
  ctx: Ctx;
  /** The launcher (tests pass a fake). */
  open?: (url: string) => Promise<OpenResult>;
  log?: AppLog;
}

export function windowRoutes(deps: WindowRouteDeps): Record<string, RouteHandler> {
  const open = deps.open ?? ((url: string) => openUiWindow(deps.ctx, url, { webviewOnly: true, log: (message) => deps.log?.info("window", message) }));
  // Clicks run one launch at a time; a second click gets the answer of the one in flight.
  let running: Promise<OpenResult> | null = null;
  return {
    "POST /ui/window/open": async () => {
      running ??= open(uiUrl(deps.ctx.config.uiPort)).finally(() => (running = null));
      const result = await running;
      const opened = result.mode === "webview2";
      return ok("ui-window", opened ? "opened" : "not_opened", { opened, mode: result.mode, reason: opened ? null : result.fallbacks.join("; ") || null }, { apply: true });
    },
  };
}
