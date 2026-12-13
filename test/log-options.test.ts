import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateConfigValue } from "../src/commands/config.ts";
import { exportLogs } from "../src/logs/export.ts";
import { pruneOldLogs } from "../src/logs/retention.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-14T00:00:00Z");

/** A state folder with a live app log, a 10 day old rotated copy and a gbrain server log. */
function state(logs?: Record<string, unknown>) {
  const stateDir = mkdtempSync(join(tmpdir(), "dock-logopt-"));
  dirs.push(stateDir);
  mkdirSync(join(stateDir, "logs"));
  const file = (name: string) => join(stateDir, "logs", name);
  writeFileSync(file("gbrain-dock.log"), "2026-12-14T00:00:00.000Z INFO [t] app-line\n");
  writeFileSync(file("gbrain-dock.log.1"), "2026-12-04T00:00:00.000Z INFO [t] old-line\n");
  utimesSync(file("gbrain-dock.log.1"), (NOW - 10 * 86_400_000) / 1000, (NOW - 10 * 86_400_000) / 1000);
  writeFileSync(file("gbrain-server.log"), "server-line\n");
  if (logs) writeFileSync(join(stateDir, "config.json"), JSON.stringify({ logs }));
  return { stateDir, old: file("gbrain-dock.log.1"), live: file("gbrain-dock.log") };
}

/** Entry names of the zip, from the local file headers. */
function entryNames(path: string): string[] {
  const bytes = Buffer.from(readFileSync(path));
  const names: string[] = [];
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50; ) {
    const nameLength = bytes.readUInt16LE(at + 26);
    names.push(bytes.subarray(at + 30, at + 30 + nameLength).toString("utf8"));
    at += 30 + nameLength + bytes.readUInt16LE(at + 28) + bytes.readUInt32LE(at + 18);
  }
  return names;
}

test("old rotated logs are kept by default and removed past logs.retentionDays", () => {
  const off = state();
  expect(pruneOldLogs(off, NOW)).toBe(0);
  expect(existsSync(off.old)).toBe(true);
  const on = state({ retentionDays: 7 });
  expect(pruneOldLogs(on, NOW)).toBe(1);
  expect([existsSync(on.old), existsSync(on.live)]).toEqual([false, true]);
});

test("the export holds only the chosen sources", async () => {
  const deps = { diagnostics: async () => ({}), secrets: async () => [] };
  const logsIn = async (logs?: Record<string, unknown>) => {
    const { stateDir } = state(logs);
    const { path } = await exportLogs({ stateDir, home: "/Users/someone", installDir: "/opt/dock" }, deps);
    return entryNames(path).filter((name) => name.startsWith("logs/")).sort();
  };
  expect(await logsIn()).toContain("logs/gbrain-server.log");
  expect(await logsIn({ exportSources: ["app"] })).toEqual(["logs/gbrain-dock.log", "logs/gbrain-dock.log.1"]);
});

test("the options are checked when set", () => {
  expect(validateConfigValue(["logs", "retentionDays"], 30)).toBe(30);
  expect(() => validateConfigValue(["logs", "retentionDays"], -1)).toThrow();
  expect(() => validateConfigValue(["logs", "exportSources"], ["nope"])).toThrow();
  expect(() => validateConfigValue(["logs", "exportSources"], [])).toThrow();
});
