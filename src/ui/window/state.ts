// Files of the management window, all under the gbrain-dock state folder:
//   run/ui-window.json   the open window (pid, window handle, how it opened; closedAt once it is closed)
//   ui-window-state.json the last size and position, restored on the next start
//   logs/ui-window.log   one line per open: which path (WebView2 window, Edge app window, browser) and why
//   tray-hints.json      which one-time tray balloons were already shown

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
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

export interface TrayHints {
  firstRunShownAt?: string;
  windowClosedShownAt?: string;
}

type StateCtx = Pick<Ctx, "stateDir">;

export const windowRecordPath = (ctx: StateCtx) => join(ctx.stateDir, "run", "ui-window.json");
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
  const file = windowLogPath(ctx);
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${now.toISOString()} [window] ${message}\n`, "utf8");
  } catch {
    // A read-only or missing log folder only loses the log line; the window still opens.
  }
}
