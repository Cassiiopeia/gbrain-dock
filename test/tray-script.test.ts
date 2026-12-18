import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PS_SCRIPT, TRAY_LABELS } from "../src/ui/tray.ts";

const ESCAPE = new RegExp(`${String.fromCharCode(92)}u[0-9a-fA-F]{4}`);

describe("tray helper script", () => {
  test("is ASCII only and takes its menu labels from GBRAIN_DOCK_TRAY_LABELS", () => {
    expect([...PS_SCRIPT].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    for (const key of Object.keys(TRAY_LABELS)) expect(PS_SCRIPT).toContain(`$labels.${key}`);
    expect(PS_SCRIPT).toContain('GetEnvironmentVariable("GBRAIN_DOCK_TRAY_LABELS")');
  });

  test("a click that opens the window hands the foreground right on before serve starts the window process", () => {
    const sendAction = PS_SCRIPT.slice(PS_SCRIPT.indexOf("function Send-Action"), PS_SCRIPT.indexOf("$notify = New-Object"));
    expect(sendAction).toContain("[ForegroundGrant]::AllowAny()");
    expect(sendAction.indexOf("AllowAny")).toBeLessThan(sendAction.indexOf("WriteLine"));
    expect(PS_SCRIPT).toContain("AllowSetForegroundWindow(-1)");
  });

  test("the bundled build (what gbrain-dock.exe runs) passes no unicode escapes to PowerShell and keeps the localized labels", async () => {
    const out = mkdtempSync(join(tmpdir(), "gbrain-dock-tray-bundle-"));
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, "..", "src", "ui", "tray.ts")], target: "bun", outdir: out });
    expect(built.success).toBe(true);
    const bundle = await built.outputs[0].text();
    // The bundle itself writes non-ASCII as escapes; inside the String.raw script they would reach PowerShell as text.
    const raw = bundle.match(/String\.raw`([^`]*)`/);
    expect(raw).not.toBeNull();
    expect(ESCAPE.test(raw![1])).toBe(false);
    const file = join(out, "tray-bundle.mjs");
    writeFileSync(file, bundle);
    const loaded = (await import(file)) as typeof import("../src/ui/tray.ts");
    expect(ESCAPE.test(loaded.PS_SCRIPT)).toBe(false);
    expect(JSON.parse(JSON.stringify(loaded.TRAY_LABELS))).toEqual({ open: "Open console", restart: "Restart server", autostart: "Start at sign-in", feedback: "Send feedback", quit: "Quit" });
  });
});
