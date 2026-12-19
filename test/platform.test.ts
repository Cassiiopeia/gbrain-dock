import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { macBundlePaths, platformFor } from "../src/core/platform.ts";
import { uninstallCommand } from "../src/commands/uninstall.ts";
import { tempCtx } from "./engine-helpers.ts";

const mac = platformFor("darwin", "arm64");
const win = platformFor("win32", "x64");


const DMG = "https://example.test/GBrain-Dock-1.2.3-macos-arm64.dmg";
const feedServer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => Response.json({ version: "9.9.9", url: "https://example.test/gbrain-dock.exe", sha256: "a".repeat(64), platforms: { "darwin-arm64": { url: DMG, sha256: "b".repeat(64) } } }),
});
afterAll(() => feedServer.stop(true));

describe("platform description", () => {

  test("path containment is case-insensitive only on Windows", () => {
    expect(win.contains("C:\\Data\\Backups", "c:/data/backups/run1")).toBe(true);
    expect(mac.contains("/Data/Backups", "/data/backups/run1")).toBe(false);
    expect(mac.contains("/Data/Backups", "/Data/Backups/run1")).toBe(true);
    expect(mac.contains("/Data/Backups", "/Data/Backups-old")).toBe(false);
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
        // The recorder deletes nothing for real: the leftover scan treats everything as gone (any host platform)
        leftovers: { exists: () => false, processes: async () => [] },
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
