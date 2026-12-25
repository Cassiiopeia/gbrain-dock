// The choice window the Apps & features "Uninstall" button opens: what to delete besides the program.
// A PowerShell WinForms form (no new dependency); the answer comes back as one JSON line on stdout, Cancel exits 1.

import { BRAND_PNG_BASE64 } from "./brand-icon.ts";
import { m } from "./i18n.ts";
import { DISPLAY_NAME } from "./product.ts";

export interface UninstallChoices {
  /** gbrain-dock settings, API key and logs (the backups folder is a separate choice). */
  settings: boolean;
  /** The backups gbrain-dock keeps: the brain before gbrain updates and the original AI tool files. */
  backups: boolean;
  /** The brain: saved pages, memories and the search index. */
  brain: boolean;
  /** Ollama and the embedding model (other tools may use them too). */
  ollama: boolean;
}

/** The data choices of every uninstall window (this one and the settings screen's): label key, the `gbrain-dock uninstall` flag and the storage locations it deletes. */
export const UNINSTALL_OPTIONS = [
  { key: "settings", flag: "remove-data", labelKey: "uninstall.option.settings", locations: ["data"] },
  { key: "backups", flag: "remove-backups", labelKey: "uninstall.option.backups", locations: ["backups"] },
  { key: "brain", flag: "remove-brain", labelKey: "uninstall.option.brain", locations: ["brain"] },
  { key: "ollama", flag: "remove-ollama", labelKey: "uninstall.option.ollama", locations: ["ollama", "ollama-models"] },
] as const satisfies readonly { key: keyof UninstallChoices; flag: string; labelKey: string; locations: string[] }[];

/** The label of a data choice with the product name filled in (the texts hold a {product} placeholder). */
export function uninstallOptionLabel(option: (typeof UNINSTALL_OPTIONS)[number], isBrainLinked = false): string {
  // A linked brain folder stays where it is: the choice must not say the brain is gone for good
  return m(option.key === "brain" && isBrainLinked ? "uninstall.option.brainLinked" : option.labelKey, { product: DISPLAY_NAME });
}

/** The window texts in the current language. */
export function uninstallLabels(isBrainLinked = false): Record<string, string> {
  return {
    title: m("uninstall.dialog.title", { product: DISPLAY_NAME }),
    heading: m("uninstall.dialog.heading"),
    headingNote: m("uninstall.dialog.headingNote"),
    keepTitle: m("uninstall.dialog.keepTitle"),
    keepNote: m("uninstall.dialog.keepNote"),
    wipeTitle: m("uninstall.dialog.wipeTitle"),
    wipeNote: m("uninstall.dialog.wipeNote"),
    ...Object.fromEntries(UNINSTALL_OPTIONS.map((option) => [option.key, uninstallOptionLabel(option, isBrainLinked)])),
    summaryCount: m("uninstall.dialog.summaryCount"),
    ok: m("uninstall.dialog.ok"),
    cancel: m("uninstall.dialog.cancel"),
  };
}

const SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$l = $env:GBRAIN_DOCK_UNINSTALL_LABELS | ConvertFrom-Json
$keys = @($env:GBRAIN_DOCK_UNINSTALL_KEYS -split ',')
function Rgb($r, $g, $b) { [System.Drawing.Color]::FromArgb($r, $g, $b) }
$text = Rgb 22 27 38; $muted = Rgb 91 100 117
$accent = Rgb 37 99 235; $accentSoft = Rgb 232 240 254; $danger = Rgb 220 38 38; $dangerSoft = Rgb 253 236 236
$form = New-Object System.Windows.Forms.Form
$form.Text = $l.title; $form.StartPosition = 'CenterScreen'; $form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false; $form.MinimizeBox = $false; $form.TopMost = $true; $form.BackColor = [System.Drawing.Color]::White
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$listHeight = 30 * $keys.Count
$form.ClientSize = New-Object System.Drawing.Size(560, (326 + $listHeight))
function New-Text($parent, $value, $x, $y, $w, $h, $size, $style, $color) {
  $label = New-Object System.Windows.Forms.Label
  $label.Text = $value; $label.Location = New-Object System.Drawing.Point($x, $y); $label.Size = New-Object System.Drawing.Size($w, $h)
  $label.Font = New-Object System.Drawing.Font('Segoe UI', $size, $style); $label.ForeColor = $color; $label.BackColor = [System.Drawing.Color]::Transparent
  $parent.Controls.Add($label)
  return $label
}
# Header: the product icon, the question, and what is always removed.
$logo = New-Object System.Windows.Forms.PictureBox
$logo.Image = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (,[Convert]::FromBase64String($env:GBRAIN_DOCK_UNINSTALL_ICON))))
$logo.SizeMode = 'Zoom'; $logo.Location = New-Object System.Drawing.Point(20, 18); $logo.Size = New-Object System.Drawing.Size(48, 48)
$form.Controls.Add($logo)
[void](New-Text $form $l.heading 80 20 460 26 13 ([System.Drawing.FontStyle]::Bold) $text)
[void](New-Text $form $l.headingNote 80 46 470 36 9 ([System.Drawing.FontStyle]::Regular) $muted)
# Two cards; clicking anywhere on a card selects it.
function New-Card($y, $title, $note) {
  $panel = New-Object System.Windows.Forms.Panel
  $panel.Location = New-Object System.Drawing.Point(20, $y); $panel.Size = New-Object System.Drawing.Size(520, 72); $panel.BorderStyle = 'FixedSingle'
  $radio = New-Object System.Windows.Forms.RadioButton
  $radio.Location = New-Object System.Drawing.Point(12, 26); $radio.Size = New-Object System.Drawing.Size(20, 20); $radio.AutoCheck = $false
  $panel.Controls.Add($radio)
  $head = New-Text $panel $title 38 8 470 22 10.5 ([System.Drawing.FontStyle]::Bold) $text
  $sub = New-Text $panel $note 38 32 470 36 9 ([System.Drawing.FontStyle]::Regular) $muted
  $form.Controls.Add($panel)
  return @{ panel = $panel; radio = $radio; click = @($panel, $head, $sub, $radio) }
}
$keep = New-Card 92 $l.keepTitle $l.keepNote
$wipe = New-Card 172 $l.wipeTitle $l.wipeNote
# The data choices, indented under the second card.
$boxes = @{}
$top = 252
foreach ($key in $keys) {
  $box = New-Object System.Windows.Forms.CheckBox
  $box.Text = $l.$key; $box.Location = New-Object System.Drawing.Point(48, $top); $box.Size = New-Object System.Drawing.Size(490, 26)
  $box.ForeColor = $text; $form.Controls.Add($box); $boxes[$key] = $box; $top += 30
}
# Footer bar: what will be deleted, and the buttons.
$footTop = $top + 12
$bar = New-Object System.Windows.Forms.Panel
$bar.Location = New-Object System.Drawing.Point(0, $footTop); $bar.Size = New-Object System.Drawing.Size(560, 62); $bar.BackColor = Rgb 243 245 248
$form.Controls.Add($bar)
$summary = New-Text $bar '' 20 20 330 24 9.5 ([System.Drawing.FontStyle]::Regular) $muted
$ok = New-Object System.Windows.Forms.Button
$ok.Text = $l.ok; $ok.Location = New-Object System.Drawing.Point(358, 14); $ok.Size = New-Object System.Drawing.Size(88, 34); $ok.DialogResult = 'OK'
$ok.FlatStyle = 'Flat'; $ok.ForeColor = [System.Drawing.Color]::White; $ok.FlatAppearance.BorderSize = 0
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = $l.cancel; $cancel.Location = New-Object System.Drawing.Point(454, 14); $cancel.Size = New-Object System.Drawing.Size(88, 34); $cancel.DialogResult = 'Cancel'
$bar.Controls.Add($ok); $bar.Controls.Add($cancel)
$form.AcceptButton = $ok; $form.CancelButton = $cancel
function Refresh-View {
  $wiping = $wipe.radio.Checked
  $keep.panel.BackColor = $(if ($wiping) { [System.Drawing.Color]::White } else { $accentSoft })
  $wipe.panel.BackColor = $(if ($wiping) { $dangerSoft } else { [System.Drawing.Color]::White })
  $count = 0
  foreach ($key in $keys) { $boxes[$key].Enabled = $wiping; if ($wiping -and $boxes[$key].Checked) { $count++ } }
  if ($count -gt 0) { $summary.Text = $l.summaryCount + ': ' + $count; $summary.ForeColor = $danger; $ok.BackColor = $danger }
  else { $summary.Text = ''; $ok.BackColor = $accent }
}
function Select-Card($wiping) {
  $wipe.radio.Checked = $wiping; $keep.radio.Checked = -not $wiping
  if ($wiping) { foreach ($key in @('settings', 'brain')) { if ($boxes.ContainsKey($key)) { $boxes[$key].Checked = $true } } }
  else { foreach ($key in $keys) { $boxes[$key].Checked = $false } }
  Refresh-View
}
foreach ($control in $keep.click) { $control.Add_Click({ Select-Card $false }) }
foreach ($control in $wipe.click) { $control.Add_Click({ Select-Card $true }) }
foreach ($key in $keys) { $boxes[$key].Add_CheckedChanged({ Refresh-View }) }
Select-Card $false
if ($form.ShowDialog() -ne 'OK') { exit 10 }
$wiping = $wipe.radio.Checked
@{ settings = ($wiping -and $boxes.settings.Checked); backups = ($wiping -and $boxes.backups.Checked); brain = ($wiping -and $boxes.brain.Checked); ollama = ($wiping -and $boxes.ContainsKey('ollama') -and $boxes.ollama.Checked) } | ConvertTo-Json -Compress
`;

/** Exit code of the script when the person pressed Cancel or closed the window; any other failure means the window could not be shown. */
const CANCEL_EXIT_CODE = 10;

/** What is removed when the window cannot be shown (PowerShell blocked, no desktop): the program only, every data folder stays. */
const KEEP_ALL: UninstallChoices = { settings: false, backups: false, brain: false, ollama: false };

/**
 * Shows the window; null when cancelled or not on Windows. A window that cannot be shown (PowerShell blocked) answers
 * "keep all data", so Uninstall on a locked-down PC still removes the program. `showOllama` is false for the user's own Ollama.
 */
export async function askUninstallChoices(showOllama = true, isBrainLinked = false): Promise<UninstallChoices | null> {
  if (process.platform !== "win32") return null;
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  try {
    const child = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      env: {
        ...process.env,
        GBRAIN_DOCK_UNINSTALL_LABELS: JSON.stringify(uninstallLabels(isBrainLinked)),
        GBRAIN_DOCK_UNINSTALL_KEYS: showOllama ? "settings,backups,brain,ollama" : "settings,backups,brain",
        GBRAIN_DOCK_UNINSTALL_ICON: BRAND_PNG_BASE64[64],
      },
    });
    const out = await new Response(child.stdout).text();
    const code = await child.exited;
    if (code === CANCEL_EXIT_CODE) return null;
    return code === 0 ? (parseChoices(out) ?? KEEP_ALL) : KEEP_ALL;
  } catch {
    // powershell.exe missing or blocked from starting.
    return KEEP_ALL;
  }
}

export function parseChoices(text: string): UninstallChoices | null {
  try {
    const value = JSON.parse(text.trim()) as Record<string, unknown>;
    return { settings: value.settings === true, backups: value.backups === true, brain: value.brain === true, ollama: value.ollama === true };
  } catch {
    return null;
  }
}
