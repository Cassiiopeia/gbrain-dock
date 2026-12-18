// Files of the management window, all under the gbrain-dock state folder:
//   run/ui-window.json   the open window (pid, window handle, how it opened; closedAt once it is closed)
//   ui-window-state.json the last size and position, restored on the next start
//   run/ui-window-fallback.json  why the last open did not end in the WebView2 window (absent once it did)
//   run/ui-last-open.json  the last Edge app window or browser open (url, time): a repeat within a few seconds is not opened again
//   logs/ui-window.log   one line per open: which path (WebView2 window, Edge app window, browser) and why
//   tray-hints.json      which one-time tray balloons were already shown

import { appendRotating } from "../../core/log-rotate.ts";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../../core/context.ts";
import { readJsonObject, sha256, writeJsonAtomic } from "../../core/fsutil.ts";
import type { Placement } from "./native.ts";
import { PRODUCT_NAME } from "../../core/product.ts";

/** How the management UI was shown. */
export type WindowMode = "webview2" | "edge-app" | "browser";

export interface WindowRecord {
  pid: number;
  hwnd: number;
  mode: WindowMode;
  url: string;
  startedAt: string;
  closedAt?: string;
}

/** The management UI was shown by something other than the WebView2 window, and why. */
export interface WindowFallback {
  mode: Exclude<WindowMode, "webview2">;
  reason: string;
  /** The registry says the Microsoft Edge WebView2 Runtime is not installed. */
  runtimeMissing: boolean;
  at: string;
}

/** The last open that went to the Edge app window or the browser (the WebView2 window keeps itself single). */
export interface LastOpen {
  url: string;
  mode: Exclude<WindowMode, "webview2">;
  at: string;
}

export interface TrayHints {
  firstRunShownAt?: string;
  windowClosedShownAt?: string;
}

type StateCtx = Pick<Ctx, "stateDir">;

export const windowRecordPath = (ctx: StateCtx) => join(ctx.stateDir, "run", "ui-window.json");
export const windowFallbackPath = (ctx: StateCtx) => join(ctx.stateDir, "run", "ui-window-fallback.json");
export const lastOpenPath = (ctx: StateCtx) => join(ctx.stateDir, "run", "ui-last-open.json");
export const windowStatePath = (ctx: StateCtx) => join(ctx.stateDir, "ui-window-state.json");
export const windowLogPath = (ctx: StateCtx) => join(ctx.stateDir, "logs", "ui-window.log");
export const trayHintsPath = (ctx: StateCtx) => join(ctx.stateDir, "tray-hints.json");
export const windowIconPath = (ctx: StateCtx) => join(ctx.stateDir, "run", "gbrain-dock-window.ico");
/** WebView2 profile (cookies, cache) of the window, kept with the rest of this gbrain-dock's state. */
export const webviewDataDir = (ctx: StateCtx) => join(ctx.stateDir, "webview2");

/** One mutex per state folder, so an isolated test run never focuses the real window. */
export function windowMutexName(ctx: StateCtx): string {
  return `Local\\${PRODUCT_NAME}-ui-${sha256(ctx.stateDir.toLowerCase()).slice(0, 16)}`;
}

export function readWindowRecord(ctx: StateCtx): WindowRecord | null {
  const read = readJsonObject(windowRecordPath(ctx));
  if (read.state !== "ok") return null;
  const value = read.value as Partial<WindowRecord>;
  return typeof value.pid === "number" && typeof value.hwnd === "number" ? (value as WindowRecord) : null;
}

export function writeWindowRecord(ctx: StateCtx, record: WindowRecord): void {
  writeJsonAtomic(windowRecordPath(ctx), record);
}

export function readWindowFallback(ctx: StateCtx): WindowFallback | null {
  const read = readJsonObject(windowFallbackPath(ctx));
  if (read.state !== "ok") return null;
  const { mode, reason, runtimeMissing, at } = read.value as Partial<WindowFallback>;
  if ((mode !== "edge-app" && mode !== "browser") || typeof reason !== "string" || typeof at !== "string") return null;
  return { mode, reason, runtimeMissing: runtimeMissing === true, at };
}

export function writeWindowFallback(ctx: StateCtx, fallback: WindowFallback): void {
  writeJsonAtomic(windowFallbackPath(ctx), fallback);
}

export function clearWindowFallback(ctx: StateCtx): void {
  rmSync(windowFallbackPath(ctx), { force: true });
}

/** A second open of the same address inside this time shows nothing new: a page outside the WebView2 window cannot be found again to bring forward. */
export const DUPLICATE_OPEN_WINDOW_MILLISECONDS = 3000;

export function readLastOpen(ctx: StateCtx): LastOpen | null {
  const read = readJsonObject(lastOpenPath(ctx));
  if (read.state !== "ok") return null;
  const { url, mode, at } = read.value as Partial<LastOpen>;
  return typeof url === "string" && (mode === "edge-app" || mode === "browser") && typeof at === "string" ? { url, mode, at } : null;
}

export function writeLastOpen(ctx: StateCtx, lastOpen: LastOpen): void {
  writeJsonAtomic(lastOpenPath(ctx), lastOpen);
}

/** The same address was opened outside the WebView2 window moments ago. */
export function isDuplicateOpen(lastOpen: LastOpen | null, url: string, now: Date): boolean {
  if (!lastOpen || lastOpen.url !== url) return false;
  const ageMilliseconds = now.getTime() - Date.parse(lastOpen.at);
  return ageMilliseconds >= 0 && ageMilliseconds < DUPLICATE_OPEN_WINDOW_MILLISECONDS;
}

const isFiniteInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);

/** The saved placement, or null when missing, damaged or too small to be a real window. */
export function readWindowState(ctx: StateCtx): Placement | null {
  const read = readJsonObject(windowStatePath(ctx));
  if (read.state !== "ok") return null;
  const { left, top, right, bottom, maximized } = read.value as Partial<Placement>;
  if (![left, top, right, bottom].every(isFiniteInt)) return null;
  if ((right as number) - (left as number) < 400 || (bottom as number) - (top as number) < 300) return null;
  return { left: left as number, top: top as number, right: right as number, bottom: bottom as number, maximized: maximized === true };
}

export function samePlacement(a: Placement | null, b: Placement | null): boolean {
  return !!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.maximized === b.maximized;
}

export function writeWindowState(ctx: StateCtx, placement: Placement): void {
  writeJsonAtomic(windowStatePath(ctx), placement);
}

export function readTrayHints(ctx: StateCtx): TrayHints {
  const read = readJsonObject(trayHintsPath(ctx));
  return read.state === "ok" ? (read.value as TrayHints) : {};
}

export function markTrayHint(ctx: StateCtx, hint: keyof TrayHints, at: Date): void {
  writeJsonAtomic(trayHintsPath(ctx), { ...readTrayHints(ctx), [hint]: at.toISOString() });
}

/** Appends one timestamped line to logs/ui-window.log; logging never stops a window from opening. */
export function logWindow(ctx: StateCtx, message: string, now = new Date()): void {
  // A read-only or missing log folder only loses the log line (appendRotating never throws); the window still opens.
  appendRotating(windowLogPath(ctx), `${now.toISOString()} [window] ${message}\n`);
}

const FAILURE_LINE = /\[window\] ui-window \(pid (\d+)\) failed: (.*)$/;

/** What `ui-window` of this pid logged when it failed (its stderr is not captured), or null. */
export function readWindowFailure(ctx: StateCtx, pid: number | null): string | null {
  if (pid === null) return null;
  let tail: string;
  try {
    tail = readFileSync(windowLogPath(ctx), "utf8").slice(-16_384);
  } catch {
    // No log yet: the opener reports the exit code alone.
    return null;
  }
  for (const line of tail.split("\n").reverse()) {
    const match = FAILURE_LINE.exec(line.trimEnd());
    if (match && Number(match[1]) === pid) return match[2];
  }
  return null;
}
