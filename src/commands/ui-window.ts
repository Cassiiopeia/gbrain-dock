// gbrain-dock ui-window [--url <url>]: the management window (WebView2). Started by the launcher, the tray and the
// installer through openUiWindow (src/ui/window/open.ts), which falls back to an Edge app window or the browser
// when this command exits with one of the codes in WINDOW_EXIT. Without --url it opens the running gbrain-dock serve's UI.

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import { readSupervisor } from "../serve/runtime.ts";
import { runWindowHost, WINDOW_EXIT } from "../ui/window/host.ts";
import { logWindow } from "../ui/window/state.ts";
import { needsOnboarding, uiUrl } from "./launch.ts";

/** Process exit code for a ui-window result, so the opener can tell why the window did not open. */
export function windowExitCode(code: string, isOk: boolean): number {
  if (code === "focused_behind") return WINDOW_EXIT.openButBehind;
  if (isOk) return 0;
  if (code === "webview_unavailable") return WINDOW_EXIT.webviewUnavailable;
  if (code === "webview2_runtime_missing") return WINDOW_EXIT.runtimeMissing;
  if (code === "window_starting") return WINDOW_EXIT.otherWindowStarting;
  return 1;
}

/** The window shows gbrain-dock's own web UI only: plain http on the loopback address. */
export function isLocalUi(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && parsed.hostname === LOOPBACK_HOST && parsed.port !== "";
  } catch {
    // Not a URL at all: not the local UI.
    return false;
  }
}

export async function uiWindowCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  let url = typeof args.flags.url === "string" ? args.flags.url : null;
  if (!url) {
    const record = readSupervisor(ctx);
    if (!record) throw new DockError("not_running", "gbrain-dock serve is not running, so there is no management UI to show", "start gbrain-dock (double-click gbrain-dock.exe) instead");
    url = uiUrl(Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort, needsOnboarding(ctx));
  }
  if (!isLocalUi(url)) throw new DockError("bad_arguments", `the management window shows only the local web UI (http://${LOOPBACK_HOST}:<port>/), not ${url}`);
  let result: Awaited<ReturnType<typeof runWindowHost>>;
  try {
    result = await runWindowHost(ctx, url);
  } catch (error) {
    // The opener does not capture this process's output: the log carries the reason (it reads this line back).
    logWindow(ctx, `ui-window (pid ${process.pid}) failed: ${error instanceof DockError ? `${error.code}: ` : ""}${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
  return ok("ui-window", result.outcome, { url, hwnd: result.hwnd, pid: process.pid });
}
