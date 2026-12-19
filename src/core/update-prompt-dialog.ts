// The question a double-clicked, outdated gbrain-dock.exe asks: install the latest release now, or later.
// A PowerShell WinForms form (same approach as uninstall-dialog.ts); exit code 0 means "update now".

import { BRAND_PNG_BASE64 } from "./brand-icon.ts";
import { m } from "./i18n.ts";
import { DISPLAY_NAME } from "./product.ts";
import { spawnShownWindowSync } from "./hidden-process.ts";

const SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$l = $env:GBRAIN_DOCK_PROMPT_LABELS | ConvertFrom-Json
$form = New-Object System.Windows.Forms.Form
$form.Text = $l.title; $form.StartPosition = 'CenterScreen'; $form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false; $form.MinimizeBox = $false; $form.TopMost = $true; $form.BackColor = [System.Drawing.Color]::White
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$form.ClientSize = New-Object System.Drawing.Size(440, 196)
$logo = New-Object System.Windows.Forms.PictureBox
$logo.Image = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (,[Convert]::FromBase64String($env:GBRAIN_DOCK_PROMPT_ICON))))
$logo.SizeMode = 'Zoom'; $logo.Location = New-Object System.Drawing.Point(20, 20); $logo.Size = New-Object System.Drawing.Size(48, 48)
$form.Controls.Add($logo)
function New-Text($value, $y, $h, $size, $style, $color) {
  $label = New-Object System.Windows.Forms.Label
  $label.Text = $value; $label.Location = New-Object System.Drawing.Point(84, $y); $label.Size = New-Object System.Drawing.Size(340, $h)
  $label.Font = New-Object System.Drawing.Font('Segoe UI', $size, $style); $label.ForeColor = $color
  $form.Controls.Add($label)
}
New-Text $l.headline 20 28 13 ([System.Drawing.FontStyle]::Bold) ([System.Drawing.Color]::FromArgb(22, 27, 38))
New-Text $l.question 54 24 10 ([System.Drawing.FontStyle]::Regular) ([System.Drawing.Color]::FromArgb(22, 27, 38))
New-Text $l.running 90 22 9 ([System.Drawing.FontStyle]::Regular) ([System.Drawing.Color]::FromArgb(91, 100, 117))
$bar = New-Object System.Windows.Forms.Panel
$bar.Location = New-Object System.Drawing.Point(0, 134); $bar.Size = New-Object System.Drawing.Size(440, 62); $bar.BackColor = [System.Drawing.Color]::FromArgb(243, 245, 248)
$ok = New-Object System.Windows.Forms.Button
$ok.Text = $l.now; $ok.Location = New-Object System.Drawing.Point(206, 14); $ok.Size = New-Object System.Drawing.Size(116, 34); $ok.DialogResult = 'OK'
$ok.FlatStyle = 'Flat'; $ok.ForeColor = [System.Drawing.Color]::White; $ok.BackColor = [System.Drawing.Color]::FromArgb(37, 99, 235); $ok.FlatAppearance.BorderSize = 0
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = $l.later; $cancel.Location = New-Object System.Drawing.Point(330, 14); $cancel.Size = New-Object System.Drawing.Size(90, 34); $cancel.DialogResult = 'Cancel'
$bar.Controls.Add($ok); $bar.Controls.Add($cancel)
$form.Controls.Add($bar)
$form.AcceptButton = $ok; $form.CancelButton = $cancel
if ($form.ShowDialog() -eq 'OK') { exit 0 } else { exit 10 }
`;

/** True for "update now"; false for "later", a closed window, a window that cannot be shown, or not Windows. */
export function askUpdateNow(version: string, runningVersion: string): boolean {
  if (process.platform !== "win32") return false;
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  const labels = {
    title: m("update.prompt.title", { product: DISPLAY_NAME }),
    now: m("update.prompt.now"),
    later: m("update.prompt.later"),
    headline: m("update.prompt.headline", { version }),
    question: m("update.prompt.question"),
    running: m("update.prompt.running", { version: runningVersion }),
  };
  // No windowsHide: its SW_HIDE start flag would also hide the window. A locked desktop must still let the launch go on.
  const run = spawnShownWindowSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
    env: { ...process.env, GBRAIN_DOCK_PROMPT_LABELS: JSON.stringify(labels), GBRAIN_DOCK_PROMPT_ICON: BRAND_PNG_BASE64[64] },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: 120_000,
  });
  return run.exitCode === 0;
}
