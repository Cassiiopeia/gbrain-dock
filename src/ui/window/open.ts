// Opens the management UI, trying in order:
//   1. the WebView2 window (`gbrain-dock ui-window`, a separate process so it outlives the launcher),
//   2. an Edge app window (msedge --app=<url>: no tabs or address bar),
//   3. the default browser.
// Each attempt and its result go to logs/ui-window.log. Every process is started detached: bun ends the
// non-detached children of a process when that process exits, which is what kept the browser from opening when
// the launcher (gbrain-dock.exe double-clicked) handed the URL to rundll32 and exited right away.
//   GBRAIN_DOCK_OPEN_URL_LOG=<file>   append the URL to <file> instead (test runs)
//   GBRAIN_DOCK_UI_WINDOW=edge-app|browser   start the order at that path (WebView2 trouble on one PC, or tests)
//   GBRAIN_DOCK_HEADLESS=1            open nothing (scripted runs); the attempt is only logged

import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { basename, win32 } from "node:path";
import type { Ctx } from "../../core/context.ts";
import { isHeadless } from "../../core/headless.ts";
import { logWindow, readWindowRecord, type WindowMode } from "./state.ts";

export interface OpenResult {
  /** "logged": GBRAIN_DOCK_OPEN_URL_LOG; "none": not on Windows, or GBRAIN_DOCK_HEADLESS=1. */
  mode: WindowMode | "logged" | "none";
  /** The WebView2 window was already open and came to the front. */
  focused?: boolean;
  pid?: number | null;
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
  /** Lets the window take the foreground (no-op in tests). */
  allowForeground?: () => void | Promise<void>;
  /** How long the WebView2 window may take to appear. */
  windowWaitMs?: number;
  pollMs?: number;
  /** Extra log line sink (gbrain-dock serve also writes to its own log). */
  log?: (message: string) => void;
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
    child = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: false });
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

async function tryWebview(ctx: Ctx, url: string, deps: OpenDeps, start: (cmd: string[]) => StartedChild): Promise<{ result?: OpenResult; reason?: string }> {
  try {
    await (deps.allowForeground ?? defaultAllowForeground)();
  } catch {
    // Without the foreground grant the window may open behind others; it still opens.
  }
  const child = start(windowCommand(ctx, deps.self ?? selfCommand(), url));
  if (!(await child.started)) return { reason: "gbrain-dock ui-window could not be started" };
  let exitCode: number | null = null;
  void child.exited.then((code) => (exitCode = code));
  const deadline = Date.now() + (deps.windowWaitMs ?? 20_000);
  while (Date.now() < deadline) {
    const record = readWindowRecord(ctx);
    if (record && record.pid === child.pid && !record.closedAt) return { result: { mode: "webview2", pid: child.pid, fallbacks: [] } };
    if (exitCode === 0) return { result: { mode: "webview2", focused: true, pid: readWindowRecord(ctx)?.pid ?? null, fallbacks: [] } };
    if (exitCode !== null) return { reason: EXIT_REASON[exitCode] ?? `gbrain-dock ui-window exited with code ${exitCode}` };
    await Bun.sleep(deps.pollMs ?? 100);
  }
  child.kill();
  return { reason: `the WebView2 window did not appear within ${Math.round((deps.windowWaitMs ?? 20_000) / 1000)}s` };
}

/** Loaded lazily: the FFI module is Windows-only. */
async function defaultAllowForeground(): Promise<void> {
  if (process.platform !== "win32") return;
  (await import("./native.ts")).allowForegroundForChildren();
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
  // macOS: the default browser for now (a native window is tracked as a follow-up); other platforms: nothing.
  if (process.platform === "darwin" && !deps.start) {
    const child = startDetached(["/usr/bin/open", url]);
    const isStarted = await child.started;
    logWindow(ctx, isStarted ? "opened by: default browser (open)" : "default browser could not be started (open)");
    return { mode: "browser", pid: child.pid, fallbacks: ["native window: not available on macOS yet"] };
  }
  if (process.platform !== "win32" && !deps.start) return { mode: "none", fallbacks: [] };
  const start = deps.start ?? startDetached;
  const write = (message: string) => {
    logWindow(ctx, message);
    deps.log?.(message);
  };
  const fallbacks: string[] = [];
  const first = ctx.env.GBRAIN_DOCK_UI_WINDOW;
  const skipWebview = first === "edge-app" || first === "browser";
  if (skipWebview) fallbacks.push(`WebView2 window skipped (GBRAIN_DOCK_UI_WINDOW=${first})`);

  if (!skipWebview) {
    const attempt = await tryWebview(ctx, url, deps, start);
    if (attempt.result) {
      write(attempt.result.focused ? "opened by: WebView2 window (already open, brought to the front)" : `opened by: WebView2 window (pid ${attempt.result.pid})`);
      return attempt.result;
    }
    fallbacks.push(`WebView2 window: ${attempt.reason}`);
    write(`WebView2 window not available: ${attempt.reason}; trying the Edge app window`);
  }

  if (first !== "browser") {
    const edge = (deps.edgePath ?? (() => findEdge(ctx.env)))();
    if (edge) {
      const child = start([edge, `--app=${url}`, "--window-size=1180,820"]);
      if (await child.started) {
        write(`opened by: Edge app window (${edge})`);
        return { mode: "edge-app", pid: child.pid, fallbacks };
      }
      fallbacks.push(`Edge app window: ${edge} could not be started`);
    } else fallbacks.push("Edge app window: msedge.exe not found");
    write(`Edge app window not available: ${fallbacks.at(-1)}; opening the default browser`);
  }

  const child = start(["rundll32.exe", "url.dll,FileProtocolHandler", url]);
  const isStarted = await child.started;
  write(isStarted ? "opened by: default browser (rundll32 url.dll)" : "default browser could not be started (rundll32)");
  return { mode: "browser", pid: child.pid, fallbacks: isStarted ? fallbacks : [...fallbacks, "default browser: rundll32 could not be started"] };
}
