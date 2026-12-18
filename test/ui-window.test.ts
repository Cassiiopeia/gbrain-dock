import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Ctx } from "../src/core/context.ts";
import { isLocalUi, windowExitCode } from "../src/commands/ui-window.ts";
import { FIRST_RUN_HINT, trayHints, WINDOW_CLOSED_HINT } from "../src/ui/tray-hints.ts";
import { icoBytes } from "../src/ui/window/icon.ts";
import { platformFor } from "../src/core/platform.ts";
import { findEdge, openUiWindow, windowCommand, type OpenDeps, type StartedChild } from "../src/ui/window/open.ts";
import {
  isDuplicateOpen,
  readTrayHints,
  readWindowState,
  windowLogPath,
  windowMutexName,
  writeWindowRecord,
  writeWindowState,
} from "../src/ui/window/state.ts";
import { tempCtx } from "./engine-helpers.ts";

const URL = "http://127.0.0.1:3242/#onboarding";

function ctxWith(env: Record<string, string> = {}): Ctx {
  return { ...tempCtx(), env };
}

/** A fake process starter: each command gets the behaviour of the first matching rule. */
function starter(ctx: Ctx, rules: { match: string; exitCode?: number; writesRecord?: boolean; fails?: boolean }[]) {
  const started: string[][] = [];
  let pid = 100;
  const start = (cmd: string[]): StartedChild => {
    started.push(cmd);
    const rule = rules.find((entry) => cmd.join(" ").includes(entry.match));
    const own = ++pid;
    if (rule?.writesRecord) writeWindowRecord(ctx, { pid: own, hwnd: 42, mode: "webview2", url: URL, startedAt: "t" });
    return {
      pid: rule?.fails ? null : own,
      started: Promise.resolve(!rule?.fails),
      exited: rule?.exitCode !== undefined ? Promise.resolve(rule.exitCode) : new Promise(() => {}),
      kill: () => {},
    };
  };
  const deps: OpenDeps = { start, self: ["C:\\gbrain-dock\\gbrain-dock.exe"], edgePath: () => "C:\\Edge\\msedge.exe", allowForeground: () => {}, windowWaitMs: 300, pollMs: 5 };
  return { deps, started };
}

describe("management window opener", () => {
  test("WebView2 window first: the started ui-window writes its record and nothing else starts", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "ui-window", writesRecord: true }]);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result).toEqual({ mode: "webview2", pid: 101, fallbacks: [] });
    expect(started).toEqual([[deps.self![0], "ui-window", "--url", URL, "--home", ctx.home]]);
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain("opened by: WebView2 window (pid 101)");
  });

  test("an open window is brought to the front: ui-window exits 0 without a new record", async () => {
    const ctx = ctxWith();
    writeWindowRecord(ctx, { pid: 7, hwnd: 42, mode: "webview2", url: URL, startedAt: "t" });
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 0 }]);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result).toEqual({ mode: "webview2", focused: true, pid: 7, fallbacks: [] });
    expect(started).toHaveLength(1);
  });

  test("an open window that stays behind others is reported as such, not as a success and not as a reason to open another window", async () => {
    const ctx = ctxWith();
    writeWindowRecord(ctx, { pid: 7, hwnd: 42, mode: "webview2", url: URL, startedAt: "t" });
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 6 }]);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result).toEqual({ mode: "webview2", focused: true, isBehindOtherWindows: true, pid: 7, fallbacks: [] });
    expect(started).toHaveLength(1);
    const log = readFileSync(windowLogPath(ctx), "utf8");
    expect(log).toContain("still behind other windows");
    expect(log).not.toContain("brought to the front");
  });

  test("another window still starting (exit 5) is waited for, so no second kind of window opens next to it", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 5 }]);
    setTimeout(() => writeWindowRecord(ctx, { pid: 9, hwnd: 42, mode: "webview2", url: URL, startedAt: "t" }), 40);
    const result = await openUiWindow(ctx, URL, { ...deps, windowWaitMs: 2000 });
    expect(result).toEqual({ mode: "webview2", pid: 9, fallbacks: [] });
    expect(started).toHaveLength(1);
  });

  test("a refused foreground grant is logged, and the window still opens", async () => {
    const ctx = ctxWith();
    const { deps } = starter(ctx, [{ match: "ui-window", writesRecord: true }]);
    await openUiWindow(ctx, URL, { ...deps, allowForeground: () => false });
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain("foreground right not granted");
  });

  test("opened five times quickly without the WebView2 window: one Edge app window", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 4 }]);
    const results = [];
    for (let attempt = 0; attempt < 5; attempt++) results.push(await openUiWindow(ctx, URL, deps));
    expect(started.filter((cmd) => cmd[0].includes("msedge"))).toHaveLength(1);
    expect(results.map((result) => result.mode)).toEqual(["edge-app", "edge-app", "edge-app", "edge-app", "edge-app"]);
    expect(results.slice(1).every((result) => result.isReused)).toBe(true);
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain("not opened again");
  });

  test("a repeat counts only for the same page and only within a few seconds", () => {
    const lastOpen = { url: URL, mode: "browser" as const, at: "2026-12-18T10:00:00.000Z" };
    expect(isDuplicateOpen(lastOpen, URL, new Date("2026-12-18T10:00:02.000Z"))).toBe(true);
    expect(isDuplicateOpen(lastOpen, URL, new Date("2026-12-18T10:00:05.000Z"))).toBe(false);
    expect(isDuplicateOpen(lastOpen, `${URL}x`, new Date("2026-12-18T10:00:01.000Z"))).toBe(false);
    expect(isDuplicateOpen(null, URL, new Date())).toBe(false);
  });

  test("WebView2 runtime missing (exit 4) falls back to the Edge app window", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 4 }]);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result.mode).toBe("edge-app");
    expect(result.fallbacks).toEqual(["WebView2 window: the WebView2 runtime is missing or broken"]);
    expect(started[1]).toEqual(["C:\\Edge\\msedge.exe", `--app=${URL}`, "--window-size=1180,820"]);
    const log = readFileSync(windowLogPath(ctx), "utf8");
    expect(log).toContain("WebView2 window not available: the WebView2 runtime is missing or broken");
    expect(log).toContain("opened by: Edge app window");
  });

  test("no window and no Edge: the default browser, started detached through rundll32", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "ui-window", exitCode: 3 }]);
    const result = await openUiWindow(ctx, URL, { ...deps, edgePath: () => null });
    expect(result.mode).toBe("browser");
    expect(result.fallbacks).toEqual(["WebView2 window: the webview library could not be loaded", "Edge app window: msedge.exe not found"]);
    expect(started.at(-1)).toEqual(["rundll32.exe", "url.dll,FileProtocolHandler", URL]);
  });

  test("a window that never appears is stopped and the next path is used", async () => {
    const ctx = ctxWith();
    const { deps } = starter(ctx, []);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result.mode).toBe("edge-app");
    expect(result.fallbacks[0]).toContain("did not appear within");
  });

  test("GBRAIN_DOCK_UI_WINDOW=browser skips the window and Edge; GBRAIN_DOCK_OPEN_URL_LOG only records the URL", async () => {
    const ctx = ctxWith({ GBRAIN_DOCK_UI_WINDOW: "browser" });
    const { deps, started } = starter(ctx, []);
    expect((await openUiWindow(ctx, URL, deps)).mode).toBe("browser");
    expect(started).toHaveLength(1);

    const logged = ctxWith();
    const file = `${logged.home}/urls.log`;
    const quiet = starter(logged, []);
    expect((await openUiWindow({ ...logged, env: { GBRAIN_DOCK_OPEN_URL_LOG: file } }, URL, quiet.deps)).mode).toBe("logged");
    expect(readFileSync(file, "utf8")).toBe(`${URL}\n`);
    expect(quiet.started).toEqual([]);
  });

  test("GBRAIN_DOCK_HEADLESS=1 opens nothing and logs the attempt", async () => {
    const ctx = ctxWith({ GBRAIN_DOCK_HEADLESS: "1" });
    const { deps, started } = starter(ctx, []);
    const result = await openUiWindow(ctx, URL, deps);
    expect(result.mode).toBe("none");
    expect(started).toEqual([]);
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain("GBRAIN_DOCK_HEADLESS=1");
  });

  test("an isolated run passes its home to the window; Edge is found in the usual folders", () => {
    const ctx = tempCtx();
    expect(windowCommand(ctx, ["gbrain-dock.exe"], URL)).toEqual(["gbrain-dock.exe", "ui-window", "--url", URL, "--home", ctx.home]);
    const env = { "ProgramFiles(x86)": "C:\\PF86", ProgramFiles: "C:\\PF" };
    expect(findEdge(env, (path) => path.startsWith("C:\\PF\\"))).toBe("C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(findEdge(env, () => false)).toBeNull();
  });
});

describe("ui-window command helpers", () => {
  test("only the local web UI is shown", () => {
    expect(isLocalUi("http://127.0.0.1:3132/#onboarding")).toBe(true);
    expect(isLocalUi("https://127.0.0.1:3132/")).toBe(false);
    expect(isLocalUi("http://example.com:3132/")).toBe(false);
    expect(isLocalUi("not a url")).toBe(false);
  });

  test("failure codes become the exit codes the opener reads", () => {
    expect(windowExitCode("closed", true)).toBe(0);
    expect(windowExitCode("webview_unavailable", false)).toBe(3);
    expect(windowExitCode("webview2_runtime_missing", false)).toBe(4);
    expect(windowExitCode("window_starting", false)).toBe(5);
    expect(windowExitCode("focused_behind", true)).toBe(6);
    expect(windowExitCode("internal_error", false)).toBe(1);
  });

  test("one mutex per state folder, case-insensitive", () => {
    const a = tempCtx();
    expect(windowMutexName(a)).toBe(windowMutexName({ stateDir: a.stateDir.toUpperCase() }));
    expect(windowMutexName(a)).not.toBe(windowMutexName(tempCtx()));
    expect(windowMutexName(a)).toMatch(/^Local\\gbrain-dock-ui-[0-9a-f]{16}$/);
  });

  test("the saved placement is read back; damaged or tiny ones are ignored", () => {
    const ctx = tempCtx();
    expect(readWindowState(ctx)).toBeNull();
    writeWindowState(ctx, { left: 10, top: 20, right: 1210, bottom: 860, maximized: true });
    expect(readWindowState(ctx)).toEqual({ left: 10, top: 20, right: 1210, bottom: 860, maximized: true });
    writeWindowState(ctx, { left: 10, top: 20, right: 50, bottom: 60, maximized: false });
    expect(readWindowState(ctx)).toBeNull();
  });

  test("the icon is a valid .ico with PNG images of 16, 24, 32, 48, 64, 128 and 256 pixels", () => {
    const ico = icoBytes();
    const view = new DataView(ico.buffer);
    expect(view.getUint16(2, true)).toBe(1);
    expect(view.getUint16(4, true)).toBe(7);
    expect([ico[6], ico[22], ico[38], ico[54], ico[70], ico[86], ico[102]]).toEqual([16, 24, 32, 48, 64, 128, 0]);
    const lastOffset = view.getUint32(102 + 12, true);
    expect(lastOffset + view.getUint32(102 + 8, true)).toBe(ico.length);
    // Each entry holds a PNG image.
    expect([...ico.slice(view.getUint32(6 + 12, true), view.getUint32(6 + 12, true) + 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});

describe("tray balloons", () => {
  test("the first-run and window-closed balloons show once each", () => {
    const ctx = tempCtx();
    const shown: string[] = [];
    const hints = trayHints(ctx, { notify: (title) => shown.push(title) }, () => {});
    hints.firstRun();
    hints.firstRun();
    hints.windowClosed();
    writeWindowRecord(ctx, { pid: 1, hwnd: 2, mode: "webview2", url: URL, startedAt: "t", closedAt: "t2" });
    hints.windowClosed();
    hints.windowClosed();
    expect(shown).toEqual([FIRST_RUN_HINT.title, WINDOW_CLOSED_HINT.title]);
    expect(Object.keys(readTrayHints(ctx)).sort()).toEqual(["firstRunShownAt", "windowClosedShownAt"]);
  });
});

describe("macOS first run: the page in the default browser", () => {
  const mac = platformFor("darwin");

  test("open ends with code 0: logged as opened, and five quick opens run open once", async () => {
    const ctx = ctxWith();
    const { deps, started } = starter(ctx, [{ match: "/usr/bin/open", exitCode: 0 }]);
    for (let attempt = 0; attempt < 5; attempt++) await openUiWindow(ctx, URL, { ...deps, platform: mac });
    expect(started).toEqual([["/usr/bin/open", URL]]);
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain("opened by: default browser (open)");
  });

  test("open failing is not reported as opened, and the log names the address to open by hand", async () => {
    const ctx = ctxWith();
    const { deps } = starter(ctx, [{ match: "/usr/bin/open", exitCode: 1 }]);
    const result = await openUiWindow(ctx, URL, { ...deps, platform: mac });
    expect(result.mode).toBe("none");
    expect(result.fallbacks).toEqual(["default browser: open exited with code 1"]);
    expect(readFileSync(windowLogPath(ctx), "utf8")).toContain(`default browser not opened: open exited with code 1; the page is at ${URL}`);
  });
});
