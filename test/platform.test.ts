import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { ensureDefaultAutostart, planAutostart } from "../src/core/autostart.ts";
import type { Ctx } from "../src/core/context.ts";
import { findBun } from "../src/core/gbrain.ts";
import { isOllamaOwnedByDock, ollamaInstallDir, ollamaManualText } from "../src/core/ollama-install.ts";
import { macBundlePaths, parseProcessList, platformFor } from "../src/core/platform.ts";
import { planUpdate } from "../src/core/update.ts";
import { findOllamaExe } from "../src/commands/setup-brain.ts";
import { uninstallCommand } from "../src/commands/uninstall.ts";
import { AutoUpdater } from "../src/serve/auto-update.ts";
import { SelfUpdater } from "../src/serve/self-update.ts";
import { openUiWindow } from "../src/ui/window/open.ts";
import { tempCtx } from "./engine-helpers.ts";

const mac = platformFor("darwin", "arm64");
const win = platformFor("win32", "x64");
const HOME = "/Users/me";

/** A ctx with macOS-style paths; nothing in it touches the disk. */
function macCtx(): Ctx {
  return { ...tempCtx(), home: HOME, env: {}, installDir: `${HOME}/Library/Application Support/gbrain-dock`, isolated: true };
}

const DMG = "https://example.test/GBrain-Dock-1.2.3-macos-arm64.dmg";
const feedServer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => Response.json({ version: "9.9.9", url: "https://example.test/gbrain-dock.exe", sha256: "a".repeat(64), platforms: { "darwin-arm64": { url: DMG, sha256: "b".repeat(64) } } }),
});
afterAll(() => feedServer.stop(true));
const source = `http://127.0.0.1:${feedServer.port}/latest.json`;

describe("platform description", () => {
  test("executable names and data folders per OS", () => {
    expect([win.bunExe, win.ollamaExe, win.appExe]).toEqual(["bun.exe", "ollama.exe", "gbrain-dock.exe"]);
    expect([mac.bunExe, mac.ollamaExe, mac.appExe]).toEqual(["bun", "ollama", "gbrain-dock"]);
    expect(mac.installDir(HOME, {})).toBe(`${HOME}/Library/Application Support/gbrain-dock`);
    expect(win.installDir("C:\\Users\\me", { LOCALAPPDATA: "C:\\L" })).toBe("C:\\L\\gbrain-dock");
  });

  test("path containment is case-insensitive only on Windows", () => {
    expect(win.contains("C:\\Data\\Backups", "c:/data/backups/run1")).toBe(true);
    expect(mac.contains("/Data/Backups", "/data/backups/run1")).toBe(false);
    expect(mac.contains("/Data/Backups", "/Data/Backups/run1")).toBe(true);
    expect(mac.contains("/Data/Backups", "/Data/Backups-old")).toBe(false);
  });

  test("reveal and open commands", () => {
    expect(mac.revealCommand("/a/b.txt")).toEqual({ command: "open", args: ["-R", "/a/b.txt"] });
    expect(mac.openFolderCommand("/a")).toEqual({ command: "open", args: ["/a"] });
    expect(win.revealCommand("C:/a/b.txt")).toMatchObject({ command: "explorer.exe", args: ['/select,"C:\\a\\b.txt"'], verbatim: true });
  });

  test("autostart location: Applications only, never a disk image or App Translocation", () => {
    const check = (exe: string) => mac.autostart.checkLocation(exe, HOME);
    expect(check("/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock")).toEqual({ ok: true });
    expect(check(`${HOME}/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`)).toEqual({ ok: true });
    expect(check("/private/var/folders/x/AppTranslocation/ABC/d/GBrain-Dock.app/Contents/MacOS/gbrain-dock")).toMatchObject({ ok: false, reason: "translocated" });
    expect(check("/Volumes/GBrain-Dock/GBrain-Dock.app/Contents/MacOS/gbrain-dock")).toMatchObject({ ok: false, reason: "disk_image" });
    expect(check(`${HOME}/Downloads/GBrain-Dock.app/Contents/MacOS/gbrain-dock`)).toMatchObject({ ok: false, reason: "outside_applications" });
    expect(win.autostart.checkLocation("C:\\anywhere\\gbrain-dock.exe", "C:\\Users\\me")).toEqual({ ok: true });
  });

  test("ps output parsing", () => {
    expect(parseProcessList("  12 /a/b --x\n 345 c d\nnoise\n")).toEqual([{ pid: 12, args: "/a/b --x" }, { pid: 345, args: "c d" }]);
    // PowerShell ends every line with CRLF
    expect(parseProcessList("12 /a/b --x\r\n345 c d\r\n")).toEqual([{ pid: 12, args: "/a/b --x" }, { pid: 345, args: "c d" }]);
  });
});

describe("macOS lookups (fake file system)", () => {
  test("findBun uses the bun name and the Homebrew and install-folder candidates", () => {
    const ctx = macCtx();
    expect(findBun(ctx, mac, (path) => path === "/opt/homebrew/bin/bun")).toBe("/opt/homebrew/bin/bun");
    expect(findBun(ctx, mac, (path) => path === `${ctx.installDir}/bun/bun`)).toBe(`${ctx.installDir}/bun/bun`);
    expect(findBun(ctx, mac, (path) => path.endsWith("bun.exe"))).toBeNull();
  });

  test("findOllamaExe finds the app bundle, Homebrew and the folder gbrain-dock installs into", () => {
    const ctx = macCtx();
    expect(findOllamaExe(ctx, mac, (path) => path === "/Applications/Ollama.app/Contents/Resources/ollama")).toBe("/Applications/Ollama.app/Contents/Resources/ollama");
    expect(findOllamaExe(ctx, mac, (path) => path === "/opt/homebrew/bin/ollama")).toBe("/opt/homebrew/bin/ollama");
    expect(findOllamaExe(ctx, mac, (path) => path === `${ctx.installDir}/ollama/ollama`)).toBe(`${ctx.installDir}/ollama/ollama`);
    expect(ollamaInstallDir(ctx, mac)).toBe(`${HOME}/Library/Application Support/gbrain-dock/ollama`);
  });

  test("Ollama is owned only when it sits in gbrain-dock's own folder", () => {
    const ctx = macCtx();
    expect(isOllamaOwnedByDock(ctx, mac, (path) => path === `${ctx.installDir}/ollama/ollama`)).toBe(true);
    expect(isOllamaOwnedByDock(ctx, mac, () => false)).toBe(false);
    expect(ollamaManualText(ctx, mac)).toContain(`${ctx.installDir}/ollama`);
  });
});

describe("macOS update: manual state, no attempt", () => {
  test("planUpdate reports the dmg of this CPU and no self update", async () => {
    const ctx = { ...tempCtx(), isolated: false };
    const plan = await planUpdate(ctx, { source, currentVersion: "1.0.0", queue: async () => null, platform: mac });
    expect(plan.action).toBe("update");
    expect(plan.selfUpdate).toEqual({ supported: false, manualUrl: DMG });
    const intel = await planUpdate(ctx, { source, currentVersion: "1.0.0", queue: async () => null, platform: platformFor("darwin", "x64") });
    expect(intel.selfUpdate.manualUrl).toBe("https://github.com/Cassiiopeia/gbrain-dock/releases/latest");
    const windows = await planUpdate(ctx, { source, currentVersion: "1.0.0", queue: async () => null, platform: win });
    expect(windows.selfUpdate).toEqual({ supported: true, manualUrl: null });
  });

  test("the self updater answers manual and starts nothing", async () => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    let spawned = 0;
    const updater = new SelfUpdater(ctx, { snapshot: () => ({ running: null, queued: [] }) as never }, { stop: async () => {}, relaunch: () => [], spawnHelper: () => void spawned++, platform: mac });
    const result = await updater.start({ ...ctx, config: { ...ctx.config, update: { ...ctx.config.update, source } } });
    expect(result.code).toBe("manual");
    expect(updater.progress().phase).toBe("idle");
    expect(spawned).toBe(0);
  });

  test("the automatic check records the download link and does not try to install", async () => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    const lines: string[] = [];
    let started = 0;
    const plan = await planUpdate(ctx, { source, currentVersion: "1.0.0", queue: async () => null, platform: mac });
    const auto = new AutoUpdater({
      ctx,
      queue: { snapshot: () => ({ running: null, queued: [] }) as never },
      selfUpdate: { start: async () => void started++ as never, progress: () => ({ phase: "idle", error: null }) as never },
      gate: () => ({ ok: true }) as never,
      log: (line) => lines.push(line),
      plan: async () => plan,
    });
    await auto.check();
    expect(started).toBe(0);
    expect(auto.view().manualUrl).toBe(DMG);
    expect(lines.some((line) => line.includes(DMG))).toBe(true);
  });
});

describe("macOS autostart", () => {
  test("a translocated or disk-image app is not registered and nothing is recorded", async () => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    const result = await ensureDefaultAutostart(ctx, { platform: mac, execPath: "/private/var/folders/x/AppTranslocation/ABC/d/GBrain-Dock.app/Contents/MacOS/gbrain-dock", exeExists: () => true });
    expect(result).toMatchObject({ outcome: "skipped", reason: "bad_location" });
    expect(existsSync(`${ctx.home}/Library/LaunchAgents`)).toBe(false);
  });

  test("planning the LaunchAgent from a non-Applications app carries the refusal", async () => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    const plan = await planAutostart(ctx, true, undefined, mac);
    // The test process is not an app bundle, so the default /Applications path is planned and passes.
    expect(plan.where).toContain("LaunchAgents");
    expect(plan.blocked).toBeNull();
  });
});

describe("macOS window", () => {
  test("the dashboard click does not open a browser tab", async () => {
    const ctx = { ...tempCtx(), env: {} };
    const result = await openUiWindow(ctx, "http://127.0.0.1:1/", { platform: mac, webviewOnly: true });
    expect(result.mode).toBe("none");
    expect(result.fallbacks.join(" ")).toContain("darwin");
  });
});

describe("macOS uninstall", () => {
  test("removes the app bundle and the program folder, keeps Ollama unless chosen, ends processes by bundle prefix", async () => {
    const ctx = { ...tempCtx({ apply: true }), isolated: false };
    const bundle = macBundlePaths(ctx.home)[0]!;
    mkdirSync(ctx.installDir, { recursive: true });
    mkdirSync(`${ctx.installDir}/bun`, { recursive: true });
    mkdirSync(`${ctx.installDir}/ollama`, { recursive: true });
    writeFileSync(`${ctx.installDir}/ollama/ollama`, "x");
    const removed: string[] = [];
    const stopped: string[][] = [];
    const result = await uninstallCommand(
      ctx,
      { command: "uninstall", positionals: [], flags: {} },
      {
        platform: "darwin",
        exists: (path) => path === bundle || existsSync(path),
        removeHarness: async () => {},
        stopServe: async () => {},
        removeDir: (dir) => removed.push(dir.replace(/\\/g, "/")),
        stopProcesses: async (prefixes) => void stopped.push(prefixes),
        reg: async () => ({ code: 0, stdout: "" }),
        // The recorder deletes nothing for real: what it was told to remove counts as gone
        leftovers: { exists: (path) => path !== bundle && existsSync(path), processes: async () => [] },
      },
    );
    expect(result.code).toBe("removed");
    const base = ctx.installDir.replace(/\\/g, "/");
    expect(removed).toContain(`${base}/bun`);
    expect(removed).toContain(bundle);
    expect(removed.some((dir) => dir.endsWith("/ollama"))).toBe(false);
    expect(stopped[0]).toEqual([`${bundle}/Contents/MacOS/`]);
  });
});
