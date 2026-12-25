// Opens the management UI, trying in order:
//   1. the WebView2 window (`gbrain-dock ui-window`, a separate process so it outlives the launcher),
//   2. an Edge app window (msedge --app=<url>: no tabs or address bar),
//   3. the default browser.
// The first start after install may be slow (cold WebView2 runtime, virus scan): it waits longer, and a WebView2 attempt
// that timed out or ended for an unclear reason is retried once. A missing runtime (registry) skips the attempt.
// When the UI is shown by 2 or 3, why is kept in run/ui-window-fallback.json (shown by the dashboard, status and
// doctor); a later WebView2 window removes it.
// A repeat open of the same page within a few seconds shows nothing new on paths 2 and 3 (run/ui-last-open.json); path 1 keeps itself single.
// Each attempt and its result go to logs/ui-window.log. Every process is started detached: bun ends the
// non-detached children of a process when that process exits, which is what kept the browser from opening when
// the launcher (gbrain-dock.exe double-clicked) handed the URL to rundll32 and exited right away.
//   GBRAIN_DOCK_OPEN_URL_LOG=<file>   append the URL to <file> instead (test runs)
//   GBRAIN_DOCK_UI_WINDOW=edge-app|browser   start the order at that path (WebView2 trouble on one PC, or tests)
//   GBRAIN_DOCK_HEADLESS=1            open nothing (scripted runs); the attempt is only logged

import { spawnShownWindow, type ChildProcess } from "../../core/hidden-process.ts";
import { appendFileSync, existsSync } from "node:fs";
import { basename, win32 } from "node:path";
import type { Ctx } from "../../core/context.ts";
import { isHeadless } from "../../core/headless.ts";
import { WINDOW_EXIT } from "./host.ts";
import { webviewRuntime, type WebviewRuntime } from "./runtime.ts";
import { hostPlatform, type Platform } from "../../core/platform.ts";
import { m } from "../../core/i18n.ts";
import { withSessionCode } from "../session.ts";
import {
  clearWindowFallback,
  isDuplicateOpen,
  logWindow,
  readLastOpen,
  readWindowFailure,
  readWindowFallback,
  readWindowRecord,
  writeLastOpen,
  writeWindowFallback,
  type LastOpen,
  type WindowMode,
} from "./state.ts";

export interface OpenResult {
  /** "logged": GBRAIN_DOCK_OPEN_URL_LOG; "none": not on Windows, or GBRAIN_DOCK_HEADLESS=1. */
  mode: WindowMode | "logged" | "none";
  /** The WebView2 window was already open and was asked to come to the front. */
  focused?: boolean;
  /** That request did not get it in front: Windows kept another window active (the taskbar button flashes). */
  isBehindOtherWindows?: boolean;
  /** The same page was opened outside the WebView2 window moments ago; nothing was opened again. */
  isReused?: boolean;
  pid?: number | null;
  /** Line for the person when no page was shown; carries the address to open by hand. */
  message?: string;
  /** Why earlier paths were skipped, in order. */
  fallbacks: string[];
}

export interface StartedChild {
  pid: number | null;
  /** Settles with the exit code; never when the process keeps running. */
  exited: Promise<number>;
  /** Settles true once the process started, false when it could not be started. */
  started: Promise<boolean>;
  kill(): void;
}

export interface OpenDeps {
  /** Starts a detached process (tests pass a fake). */
  start?: (cmd: string[]) => StartedChild;
  /** Command that runs this gbrain-dock (gbrain-dock.exe, or bun + cli.ts from a checkout). */
  self?: string[];
  edgePath?: () => string | null;
  /** Lets the window take the foreground (no-op in tests); false when Windows refused to grant it. */
  allowForeground?: () => boolean | void | Promise<boolean | void>;
  /** How long the WebView2 window may take to appear. */
  windowWaitMs?: number;
  /** The same on the first start, when no window was ever recorded (cold runtime, virus scan). */
  firstWindowWaitMs?: number;
  /** Pause before the one retry of the WebView2 attempt. */
  retryDelayMs?: number;
  pollMs?: number;
  /** The WebView2 Runtime check (default: the registry). */
  runtime?: () => Promise<WebviewRuntime>;
  /** Try the WebView2 window only and open nothing else when it fails (the dashboard's "Open in app window" button). */
  webviewOnly?: boolean;
  /** Shows a line to the person in the terminal (default: stderr, so the JSON result on stdout stays clean). */
  notify?: (message: string) => void;
  /** Extra log line sink (serve also writes to its own log). */
  log?: (message: string) => void;
  /** Platform description (tests pass platformFor("darwin")). */
  platform?: Platform;
}

export function selfCommand(execPath = process.execPath, argv = process.argv): string[] {
  const exe = basename(execPath).toLowerCase();
  return exe === "bun.exe" || exe === "bun" ? [execPath, argv[1]] : [execPath];
}

/** The `gbrain-dock ui-window` command for this gbrain-dock and state folder. */
export function windowCommand(ctx: Pick<Ctx, "isolated" | "home">, self: string[], url: string): string[] {
  return [...self, "ui-window", "--url", url, ...(ctx.isolated ? ["--home", ctx.home] : [])];
}

/** msedge.exe from the usual install folders, or null. */
export function findEdge(env: Record<string, string | undefined>, exists: (path: string) => boolean = existsSync): string | null {
  const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter((root): root is string => !!root);
  for (const root of roots) {
    const candidate = win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe");
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** Detached and not hidden: no console (DETACHED_PROCESS), and the window shows (a hidden start would hide it). */
export const startDetached = (cmd: string[]): StartedChild => {
  let child: ChildProcess;
  try {
    child = spawnShownWindow(cmd[0], cmd.slice(1));
  } catch {
    // spawn throws only for bad arguments; report it as "not started" like an asynchronous spawn error.
    return { pid: null, exited: Promise.resolve(-1), started: Promise.resolve(false), kill: () => {} };
  }
  const exited = new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? -1));
    child.once("error", () => resolve(-1));
  });
  const started = new Promise<boolean>((resolve) => {
    child.once("spawn", () => resolve(true));
    child.once("error", () => resolve(false));
  });
  child.unref();
  return {
    pid: child.pid ?? null,
    exited,
    started,
    kill: () => {
      child.kill();
    },
  };
};

const EXIT_REASON: Record<number, string> = {
  3: "the webview library could not be loaded",
  4: "the WebView2 runtime is missing or broken",
  5: "another management window is still starting",
};
/** Exit codes that cannot change on a second try. */
const FINAL_EXIT = new Set([3, 4]);
/** How long the macOS `open` command may run before it counts as started (it normally ends at once). */
const BROWSER_OPEN_WAIT_MS = 3000;
/** How long to wait for another window that holds the single-window lock to show up. */
const OTHER_WINDOW_START_WAIT_MS = 8000;
const WINDOW_WAIT_MS = 20_000;
const FIRST_WINDOW_WAIT_MS = 45_000;
const RETRY_DELAY_MS = 1500;

interface WebviewAttempt {
  result?: OpenResult;
  reason?: string;
  /** A second try may work (timeout, another window starting, an unclear exit); false for a missing runtime or library. */
  retry?: boolean;
  /** `gbrain-dock ui-window` ended with the runtime-missing code. */
  runtimeBroken?: boolean;
}

async function tryWebview(ctx: Ctx, url: string, deps: OpenDeps, start: (cmd: string[]) => StartedChild, waitMs: number, write: (message: string) => void): Promise<WebviewAttempt> {
  try {
    // False: this process holds no foreground right to hand on (a tray click goes to the tray helper, not to serve).
    if ((await (deps.allowForeground ?? defaultAllowForeground)()) === false) write("foreground right not granted by Windows: the window may open behind others");
  } catch {
    // Without the foreground grant the window may open behind others; it still opens.
  }
  // A record that differs from this one is written by a window that started after this open began.
  const recordBefore = readWindowRecord(ctx);
  const child = start(windowCommand(ctx, deps.self ?? selfCommand(), url));
  if (!(await child.started)) return { reason: "gbrain-dock ui-window could not be started" };
  let exitCode: number | null = null;
  let otherStartingSince: number | null = null;
  void child.exited.then((code) => (exitCode = code));
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const record = readWindowRecord(ctx);
    if (record && record.pid === child.pid && !record.closedAt) return { result: { mode: "webview2", pid: child.pid, fallbacks: [] } };
    if (exitCode === 0) return { result: { mode: "webview2", focused: true, pid: readWindowRecord(ctx)?.pid ?? null, fallbacks: [] } };
    if (exitCode === WINDOW_EXIT.otherWindowStarting) {
      // Another ui-window holds the single-window lock and is still creating its window (quick repeated opens): wait for it, never add a second kind of window.
      const record = readWindowRecord(ctx);
      const isNewWindow = !!record && !record.closedAt && (record.pid !== recordBefore?.pid || record.startedAt !== recordBefore?.startedAt);
      if (isNewWindow) return { result: { mode: "webview2", pid: record.pid, fallbacks: [] } };
      // The other start may have failed without a record: after a while the retry takes over the lock itself.
      otherStartingSince ??= Date.now();
      if (Date.now() - otherStartingSince > OTHER_WINDOW_START_WAIT_MS) return { reason: EXIT_REASON[WINDOW_EXIT.otherWindowStarting], retry: true };
      await Bun.sleep(deps.pollMs ?? 100);
      continue;
    }
    if (exitCode === WINDOW_EXIT.openButBehind) return { result: { mode: "webview2", focused: true, isBehindOtherWindows: true, pid: readWindowRecord(ctx)?.pid ?? null, fallbacks: [] } };
    if (exitCode !== null) {
      // gbrain-dock ui-window logs what failed before it exits (its output is not captured).
      const detail = readWindowFailure(ctx, child.pid);
      const reason = EXIT_REASON[exitCode] ?? `gbrain-dock ui-window exited with code ${exitCode}`;
      return { reason: detail ? `${reason}: ${detail}` : reason, retry: !FINAL_EXIT.has(exitCode), runtimeBroken: exitCode === 4 };
    }
    await Bun.sleep(deps.pollMs ?? 100);
  }
  child.kill();
  return { reason: `the WebView2 window did not appear within ${Math.round(waitMs / 1000)}s`, retry: true };
}

/** Loaded lazily: the FFI module is Windows-only. */
async function defaultAllowForeground(): Promise<boolean | void> {
  if (process.platform !== "win32") return;
  return (await import("./native.ts")).allowForegroundForChildren();
}

/** The exit code if the process ends within the wait, else null (still running). */
async function exitCodeWithin(child: StartedChild, waitMs: number): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)));
  try {
    return await Promise.race([child.exited, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Remembers an Edge app window or browser open, so a repeat within moments is not opened again; a write failure only allows the repeat. */
function rememberOpen(ctx: Ctx, url: string, mode: LastOpen["mode"]): void {
  try {
    writeLastOpen(ctx, { url, mode, at: ctx.now().toISOString() });
  } catch {
    // Without the record a quick second open shows a second window; nothing else depends on it.
  }
}

/** Remembers why the UI is not in the WebView2 window; a write failure only loses the dashboard hint. */
function rememberFallback(ctx: Ctx, mode: "edge-app" | "browser", reason: string, runtimeMissing: boolean): void {
  try {
    writeWindowFallback(ctx, { mode, reason, runtimeMissing, at: ctx.now().toISOString() });
  } catch {
    // The log line already says why; only the dashboard notice is lost.
  }
}

function forgetFallback(ctx: Ctx): void {
  try {
    clearWindowFallback(ctx);
  } catch {
    // A file that cannot be removed leaves a stale notice; the next successful open tries again.
  }
}

/** Shows the management UI by the first path that works and says which one it was. */
export async function openUiWindow(ctx: Ctx, url: string, deps: OpenDeps = {}): Promise<OpenResult> {
  const testLog = ctx.env.GBRAIN_DOCK_OPEN_URL_LOG;
  if (testLog) {
    appendFileSync(testLog, `${url}\n`, "utf8");
    return { mode: "logged", fallbacks: [] };
  }
  if (isHeadless(ctx)) {
    logWindow(ctx, `not opened (GBRAIN_DOCK_HEADLESS=1): ${url}`);
    return { mode: "none", fallbacks: ["GBRAIN_DOCK_HEADLESS=1"] };
  }
  const write = (message: string) => {
    logWindow(ctx, message);
    deps.log?.(message);
  };
  // Five quick opens show one page: the WebView2 window keeps itself single (named mutex), the Edge app window and the browser are held back here.
  const lastOpen = deps.webviewOnly ? null : readLastOpen(ctx);
  if (lastOpen && isDuplicateOpen(lastOpen, url, ctx.now())) {
    write(`not opened again: the same page was opened by the ${lastOpen.mode} a moment ago`);
    return { mode: lastOpen.mode, isReused: true, fallbacks: [] };
  }
  // Without a native window (macOS) the launcher opens the default browser; a dashboard click asks for the app window only, so no extra tab opens for it.
  const platform = deps.platform ?? hostPlatform;
  if (!platform.nativeWindow && (!deps.start || deps.platform)) {
    const argv = platform.openUrlCommand(await withSessionCode(ctx, url));
    if (deps.webviewOnly) return { mode: "none", fallbacks: [`native window: not available on ${platform.id}`] };
    if (!argv) return { mode: "none", fallbacks: [] };
    const child = (deps.start ?? startDetached)(argv);
    const isStarted = await child.started;
    // `open` ends within a moment; a failing code means no browser took the page (no default browser, damaged settings).
    const exitCode = isStarted ? await exitCodeWithin(child, BROWSER_OPEN_WAIT_MS) : null;
    if (!isStarted || (exitCode !== null && exitCode !== 0)) {
      const reason = isStarted ? `open exited with code ${exitCode}` : "open could not be started";
      write(`default browser not opened: ${reason}; the page is at ${url}`);
      // No page on screen: the address goes to the terminal and the result, not only to the log
      // A code of its own: the one in the command above may be spent
      const message = m("window.01", { url: await withSessionCode(ctx, url) });
      (deps.notify ?? ((line) => void process.stderr.write(`${line}\n`)))(message);
      return { mode: "none", pid: child.pid, message, fallbacks: [`default browser: ${reason}`] };
    }
    write(exitCode === 0 ? "opened by: default browser (open)" : `default browser asked to open (open still running after ${BROWSER_OPEN_WAIT_MS / 1000}s)`);
    rememberOpen(ctx, url, "browser");
    return { mode: "browser", pid: child.pid, fallbacks: [`native window: not available on ${platform.id}`] };
  }
  const start = deps.start ?? startDetached;
  const fallbacks: string[] = [];
  const first = ctx.env.GBRAIN_DOCK_UI_WINDOW;
  const skipWebview = !deps.webviewOnly && (first === "edge-app" || first === "browser");
  if (skipWebview) fallbacks.push(`WebView2 window skipped (GBRAIN_DOCK_UI_WINDOW=${first})`);
  let webviewReason: string | null = null;
  let isRuntimeMissing = false;

  if (!skipWebview) {
    const runtime = await (deps.runtime ?? (() => webviewRuntime()))();
    let attempt: WebviewAttempt;
    if (runtime.state === "missing") {
      // Not worth the wait: the window cannot open without the runtime.
      attempt = { reason: "the Microsoft Edge WebView2 Runtime is not installed (no EdgeUpdate client entry in the registry)", runtimeBroken: true };
    } else {
      const isFirstStart = readWindowRecord(ctx) === null;
      const wait = deps.windowWaitMs ?? WINDOW_WAIT_MS;
      attempt = await tryWebview(ctx, url, deps, start, isFirstStart ? deps.firstWindowWaitMs ?? deps.windowWaitMs ?? FIRST_WINDOW_WAIT_MS : wait, write);
      if (!attempt.result && attempt.retry) {
        write(`WebView2 window not available: ${attempt.reason}; trying it once more`);
        await Bun.sleep(deps.retryDelayMs ?? RETRY_DELAY_MS);
        attempt = await tryWebview(ctx, url, deps, start, wait, write);
      }
    }
    if (attempt.result) {
      forgetFallback(ctx);
      write(
        attempt.result.isBehindOtherWindows
          ? "opened by: WebView2 window (already open, but still behind other windows; the line above says what was tried)"
          : attempt.result.focused
            ? "opened by: WebView2 window (already open, brought to the front)"
            : `opened by: WebView2 window (pid ${attempt.result.pid})`,
      );
      return attempt.result;
    }
    webviewReason = attempt.reason ?? "unknown";
    isRuntimeMissing = runtime.state === "missing" || (!!attempt.runtimeBroken && runtime.state !== "present");
    fallbacks.push(`WebView2 window: ${webviewReason}`);
    if (deps.webviewOnly) {
      // Keeps the mode the UI is already shown in; only the reason and time change.
      write(`WebView2 window not available: ${webviewReason}`);
      rememberFallback(ctx, readWindowFallback(ctx)?.mode ?? "browser", fallbacks.join("; "), isRuntimeMissing);
      return { mode: "none", fallbacks };
    }
    write(`WebView2 window not available: ${webviewReason}; trying the Edge app window`);
  }

  if (first !== "browser") {
    const edge = (deps.edgePath ?? (() => findEdge(ctx.env)))();
    if (edge) {
      const child = start([edge, `--app=${await withSessionCode(ctx, url)}`, "--window-size=1180,820"]);
      if (await child.started) {
        write(`opened by: Edge app window (${edge})`);
        rememberOpen(ctx, url, "edge-app");
        if (webviewReason) rememberFallback(ctx, "edge-app", fallbacks.join("; "), isRuntimeMissing);
        return { mode: "edge-app", pid: child.pid, fallbacks };
      }
      fallbacks.push(`Edge app window: ${edge} could not be started`);
    } else fallbacks.push("Edge app window: msedge.exe not found");
    write(`Edge app window not available: ${fallbacks.at(-1)}; opening the default browser`);
  }

  const child = start(["rundll32.exe", "url.dll,FileProtocolHandler", await withSessionCode(ctx, url)]);
  const isStarted = await child.started;
  write(isStarted ? "opened by: default browser (rundll32 url.dll)" : "default browser could not be started (rundll32)");
  if (isStarted) rememberOpen(ctx, url, "browser");
  if (!isStarted) fallbacks.push("default browser: rundll32 could not be started");
  if (webviewReason) rememberFallback(ctx, "browser", fallbacks.join("; "), isRuntimeMissing);
  return { mode: "browser", pid: child.pid, fallbacks };
}
