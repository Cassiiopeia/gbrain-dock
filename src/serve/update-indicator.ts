// The small "updating" window shown while gbrain-dock stops, swaps its exe and starts the new one. It is a separate
// PowerShell process (WinForms, like the tray) so it outlives the supervisor, and it closes itself when the flag file
// <stateDir>\run\updating disappears (or after a safety timeout). The text follows the flag's "message" field.

import { spawn } from "node:child_process";
import type { Ctx } from "../core/context.ts";
import { isTrayOff } from "../core/headless.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { updatingFlagPath } from "./update-job.ts";

export const INDICATOR_TITLE = DISPLAY_NAME;
const INDICATOR_MAX_MINUTES = 20;

/** ASCII only: the title and text arrive through the environment (see the tray script for why). */
export const INDICATOR_SCRIPT = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$flag = $env:GBRAIN_DOCK_UPDATE_FLAG
$deadline = (Get-Date).AddMinutes([int]$env:GBRAIN_DOCK_UPDATE_MAX_MINUTES)
$form = New-Object System.Windows.Forms.Form
$form.Text = $env:GBRAIN_DOCK_UPDATE_TITLE
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.ControlBox = $false
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.ClientSize = New-Object System.Drawing.Size(400, 92)
$label = New-Object System.Windows.Forms.Label
$label.Location = New-Object System.Drawing.Point(16, 14)
$label.Size = New-Object System.Drawing.Size(368, 24)
$label.Text = $env:GBRAIN_DOCK_UPDATE_TEXT
$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 30
$bar.Location = New-Object System.Drawing.Point(16, 50)
$bar.Size = New-Object System.Drawing.Size(368, 18)
$form.Controls.Add($label)
$form.Controls.Add($bar)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({
  if (-not (Test-Path -LiteralPath $flag) -or (Get-Date) -gt $deadline) { $timer.Stop(); $form.Close(); return }
  try {
    $state = Get-Content -LiteralPath $flag -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($state.message -and $label.Text -ne $state.message) { $label.Text = $state.message }
  } catch { return }
})
$timer.Start()
[void]$form.ShowDialog()
`;

/** The window text while the update runs, in the current language. */
export function indicatorText(): string {
  return m("update.indicator.text", { product: DISPLAY_NAME });
}

export type IndicatorSpawn = (cmd: string[], env: Record<string, string>) => void;

const realSpawn: IndicatorSpawn = (cmd, env) => {
  const child = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: true, env });
  child.once("error", () => {
    // No powershell.exe: the update goes on without the window; the web UI banner and the log still show it.
  });
  child.unref();
};

/** Shows the window; false when none is shown (not Windows, GBRAIN_DOCK_HEADLESS=1, isolated run without GBRAIN_DOCK_HEADLESS=0). */
export function showUpdateIndicator(ctx: Pick<Ctx, "env" | "isolated" | "stateDir">, text = indicatorText(), start: IndicatorSpawn = realSpawn): boolean {
  if (process.platform !== "win32" || isTrayOff(ctx)) return false;
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(ctx.env)) if (value !== undefined) env[name] = value;
  Object.assign(env, { GBRAIN_DOCK_UPDATE_FLAG: updatingFlagPath(ctx), GBRAIN_DOCK_UPDATE_TITLE: INDICATOR_TITLE, GBRAIN_DOCK_UPDATE_TEXT: text, GBRAIN_DOCK_UPDATE_MAX_MINUTES: String(INDICATOR_MAX_MINUTES) });
  const encoded = Buffer.from(INDICATOR_SCRIPT, "utf16le").toString("base64");
  start(["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], env);
  return true;
}
