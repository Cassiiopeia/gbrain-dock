// `gbrain-dock ui-window`: the management window itself. A WebView2 window (through the webview library embedded in gbrain-dock.exe)
// showing the web UI of `gbrain-dock serve`; the window opens it with a one-time code (ui/session.ts).
// One window per state folder: a second start brings the open one to the front and exits. Closing the window ends
// only this process; gbrain-dock serve and its tray icon keep running.

import { DISPLAY_NAME } from "../../core/product.ts";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DockError } from "../../core/contract.ts";
import type { Ctx } from "../../core/context.ts";
import { describeFront, type FrontResult } from "./front.ts";
import { icoBytes } from "./icon.ts";
import type { Placement, Webview } from "./native.ts";
import {
  logWindow,
  readWindowRecord,
  readWindowState,
  samePlacement,
  webviewDataDir,
  windowIconPath,
  windowMutexName,
  writeWindowRecord,
  writeWindowState,
} from "./state.ts";
import { m } from "../../core/i18n.ts";
import { withSessionCode } from "../session.ts";

/** Window title in the current language. */
export function windowTitle(): string {
  return m("host.01", { product: DISPLAY_NAME });
}
const DEFAULT_SIZE = { width: 1180, height: 820 };
const MIN_SIZE = { width: 760, height: 540 };
/** Exit codes the opener reads to choose the next path (6: the open window was asked to come forward and is still behind others). */
export const WINDOW_EXIT = { webviewUnavailable: 3, runtimeMissing: 4, otherWindowStarting: 5, openButBehind: 6 } as const;

/** The page can tell it runs in this window (the dashboard hides its "app window not opened" notice there). */
const APP_WINDOW_FLAG = "__dockAppWindow";

/** Page script: report the window placement on resize, every few seconds (moves have no event) and before unload. */
const SAVE_SCRIPT = `(() => {
  const save = () => { try { window.__dockSaveWindow && window.__dockSaveWindow(); } catch (e) { return; /* the window is closing */ } };
  let timer = 0;
  window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(save, 400); });
  window.addEventListener("beforeunload", save);
  setInterval(save, 3000);
})();`;

export interface HostResult {
  /** "focused_behind": the open window could not be brought in front of the window Windows keeps active. */
  outcome: "closed" | "focused" | "focused_behind";
  hwnd: number | null;
}

type Native = typeof import("./native.ts");

async function loadNative(): Promise<{ native: Native; library: string }> {
  try {
    const native = await import("./native.ts");
    const { default: library } = await import("./webview-library.ts");
    return { native, library };
  } catch (error) {
    throw new DockError("webview_unavailable", `the webview library could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Brings the window another process opened to the front; null when that process has no usable window yet. */
async function focusExisting(ctx: Ctx, native: Native): Promise<FrontResult | null> {
  const record = readWindowRecord(ctx);
  if (!record || record.closedAt) return null;
  // A record left by a crashed window may name a handle another program owns now.
  if (!native.isWindowOfProcess(record.hwnd, record.pid)) return null;
  return native.focusWindow(record.hwnd);
}

/** Opens the embedded library; when Windows refuses to load it from inside gbrain-dock.exe, from a copy in the state folder. */
function openWebview(ctx: Ctx, native: Native, library: string): Webview | null {
  try {
    return native.createWebview(library);
  } catch (embedded) {
    // Retried below from a plain file; the first error is part of the message if that fails too.
    const copy = join(ctx.stateDir, "run", "libwebview.dll");
    try {
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(library, copy);
      return native.createWebview(copy);
    } catch (error) {
      throw new DockError("webview_unavailable", `the webview library failed to load: ${String(embedded)}; copy: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export async function runWindowHost(ctx: Ctx, url: string): Promise<HostResult> {
  if (process.platform !== "win32") throw new DockError("webview_unavailable", "the management window runs on Windows only");
  const { native, library } = await loadNative();

  if (!native.acquireSingleInstance(windowMutexName(ctx))) {
    const front = await focusExisting(ctx, native);
    if (front) {
      logWindow(ctx, `already open: WebView2 window ${describeFront(front)} (pid ${process.pid} exits)`);
      return { outcome: front.state === "behind" ? "focused_behind" : "focused", hwnd: readWindowRecord(ctx)?.hwnd ?? null };
    }
    throw new DockError("window_starting", "another management window is still starting");
  }

  mkdirSync(webviewDataDir(ctx), { recursive: true });
  native.setProcessEnv("WEBVIEW2_USER_DATA_FOLDER", webviewDataDir(ctx));
  const view = openWebview(ctx, native, library);
  if (!view) throw new DockError("webview2_runtime_missing", "WebView2 could not start (Microsoft Edge WebView2 Runtime missing or broken)");

  const { hwnd } = view;
  view.setTitle(windowTitle());
  const icon = windowIconPath(ctx);
  try {
    mkdirSync(dirname(icon), { recursive: true });
    writeFileSync(icon, icoBytes());
    native.setWindowIcon(hwnd, icon);
  } catch (error) {
    // Without the icon file the window keeps the default icon; everything else works.
    logWindow(ctx, `window icon not set: ${error instanceof Error ? error.message : String(error)}`);
  }
  view.setSize(MIN_SIZE.width, MIN_SIZE.height, 1);
  view.setSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height, 0);
  const saved = readWindowState(ctx);
  const restored = saved ? native.applyPlacement(hwnd, saved) : false;
  native.showWindow(hwnd, restored && saved?.maximized ? native.SW_SHOWMAXIMIZED : native.SW_SHOW);
  // The saved position may still hang off a monitor that was unplugged or resized; the log keeps what really happened.
  const front = await native.focusWindow(hwnd);

  let last: Placement | null = saved;
  view.bind("__dockSaveWindow", () => {
    const now = native.readPlacement(hwnd);
    if (!now || samePlacement(now, last)) return;
    last = now;
    try {
      writeWindowState(ctx, now);
    } catch (error) {
      // The size is remembered on the next change; a failed write never closes the window.
      logWindow(ctx, `window size not saved: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  view.init(`window.${APP_WINDOW_FLAG} = true;\n${SAVE_SCRIPT}`);
  // The code goes into the window only: the record and the log keep the plain address
  view.navigate(await withSessionCode(ctx, url));

  const record = { pid: process.pid, hwnd, mode: "webview2" as const, url, startedAt: ctx.now().toISOString() };
  writeWindowRecord(ctx, record);
  logWindow(ctx, `WebView2 window opened (pid ${process.pid}, ${restored ? "saved size" : "default size"}): ${url}; ${describeFront(front)}`);
  view.run();
  view.destroy();
  writeWindowRecord(ctx, { ...record, closedAt: ctx.now().toISOString() });
  logWindow(ctx, `WebView2 window closed (pid ${process.pid}); gbrain-dock serve keeps running in the tray`);
  return { outcome: "closed", hwnd };
}
