// Engine API route of the dashboard's "open in app window": runs the window launcher again, WebView2 only, so a click in
// the browser never opens one more browser window.

import { ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { uiUrl } from "../core/endpoints.ts";
import { m } from "../core/i18n.ts";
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
      // A window Windows left behind the others is not "opened" for the person who clicked
      const isBehind = result.mode === "webview2" && result.isBehindOtherWindows === true;
      const opened = result.mode === "webview2" && !isBehind;
      const reason = isBehind ? m("window.02") : opened ? null : result.fallbacks.join("; ") || null;
      return ok("ui-window", opened ? "opened" : isBehind ? "behind" : "not_opened", { opened, mode: result.mode, reason }, { apply: true });
    },
  };
}
