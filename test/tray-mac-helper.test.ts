// The macOS menu-bar helper (scripts/menu-bar.swift) against the tray protocol of src/ui/tray.ts: it starts, takes state lines, ends on "quit" and when stdin closes.
// Runs on macOS only (it compiles the Swift file); the home folder is a temp folder, nothing of the installed app or LaunchAgents is touched.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRAY_INK } from "../src/core/brand-icon.ts";
import { TRAY_LABELS } from "../src/ui/tray.ts";

const isMac = process.platform === "darwin";
const HELPER_EXIT_WAIT_MILLISECONDS = 10_000;
const SWIFT_COMPILE_TIMEOUT_MILLISECONDS = 180_000; // bun's default hook timeout (5 s) killed the compile on a CI runner

let workFolder = "";
let helperPath = "";

beforeAll(() => {
  if (!isMac) return;
  workFolder = mkdtempSync(join(tmpdir(), "gbrain-dock-menu-bar-"));
  helperPath = join(workFolder, "DockMenu");
  const compile = Bun.spawnSync(["xcrun", "swiftc", "-O", "scripts/menu-bar.swift", "-o", helperPath], { stdout: "pipe", stderr: "pipe" });
  if (compile.exitCode !== 0) throw new Error(`swiftc failed: ${new TextDecoder().decode(compile.stderr).slice(-400)}`);
}, SWIFT_COMPILE_TIMEOUT_MILLISECONDS);

afterAll(() => {
  if (workFolder) rmSync(workFolder, { recursive: true, force: true });
});

function startHelper() {
  return Bun.spawn([helperPath], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: workFolder, GBRAIN_DOCK_TRAY_LABELS: JSON.stringify(TRAY_LABELS), GBRAIN_DOCK_TEMPLATE: TRAY_INK[32] },
  });
}

/** Resolves with the exit code, or "timeout" when the helper is still running (it is killed then). */
async function exitCodeWithin(child: ReturnType<typeof startHelper>): Promise<number | "timeout"> {
  const outcome = await Promise.race([child.exited, Bun.sleep(HELPER_EXIT_WAIT_MILLISECONDS).then(() => "timeout" as const)]);
  if (outcome === "timeout") child.kill();
  return outcome;
}

describe.skipIf(!isMac)("macOS menu-bar helper", () => {
  test("takes a state line and ends cleanly on the quit line", async () => {
    const child = startHelper();
    child.stdin.write(`${JSON.stringify({ type: "state", health: "running", tooltip: "GBrain-Dock", autostart: true })}\n`);
    await child.stdin.flush();
    await Bun.sleep(1000);
    expect(child.exitCode).toBeNull(); // still running after the state line
    child.stdin.write(`${JSON.stringify({ type: "quit" })}\n`);
    await child.stdin.flush();
    expect(await exitCodeWithin(child)).toBe(0);
  });

  test("ends when the supervisor closes stdin", async () => {
    const child = startHelper();
    await Bun.sleep(1000);
    expect(child.exitCode).toBeNull(); // still running before stdin closes
    child.stdin.end();
    expect(await exitCodeWithin(child)).toBe(0);
  });
});
