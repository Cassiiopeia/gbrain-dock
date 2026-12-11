import { BRAND_PNG_BASE64 } from "../core/brand-icon.ts";
import type { ServiceHealth } from "./types.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { labels } from "../core/i18n.ts";

export type TrayAction = "open_ui" | "restart" | "toggle_autostart" | "menu_opening" | "feedback" | "quit";
const TRAY_ACTIONS: readonly TrayAction[] = ["open_ui", "restart", "toggle_autostart", "menu_opening", "feedback", "quit"];

export interface TrayState {
  health: ServiceHealth;
  /** Shown on hover; Windows truncates NotifyIcon text to 63 characters. */
  tooltip?: string;
  /** Check mark of the "start at sign-in" menu item; omitted leaves it as it is. */
  autostart?: boolean;
}

export interface TrayOptions {
  initialHealth?: ServiceHealth;
  initialTooltip?: string;
  initialAutostart?: boolean;
  onAction: (action: TrayAction) => void | Promise<void>;
}

export interface TrayHandle {
  update: (state: TrayState) => void;
  /** Shows a balloon notification next to the icon; clicking it opens the management window. */
  notify?: (title: string, text: string) => void;
  /** Removes the icon and ends the helper process. */
  stop: () => void;
  /** Settles when the helper process has exited (after stop(), "quit", or a crash). */
  exited: Promise<void>;
}

export type TrayFactory = (opts: TrayOptions) => TrayHandle;

/**
 * Menu labels, handed to the helper in GBRAIN_DOCK_TRAY_LABELS (JSON). They must stay out of PS_SCRIPT: bun build writes
 * non-ASCII characters of the bundle as \uXXXX escapes, which a String.raw template keeps as literal text, so the
 * compiled gbrain-dock.exe showed escapes instead of Korean in the menu. The rule no-non-ascii-in-string-raw keeps it that way.
 */
export const TRAY_LABELS = labels({ open: "tray.01", restart: "tray.02", autostart: "tray.03", feedback: "tray.feedback", quit: "tray.04" });

/** The helper script; ASCII only (see TRAY_LABELS). */
export const PS_SCRIPT = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$script:brand = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (,[Convert]::FromBase64String($env:GBRAIN_DOCK_TRAY_ICON))))
$script:iconCache = @{}
function Get-StatusIcon([string]$health) {
  if ($script:iconCache.ContainsKey($health)) { return $script:iconCache[$health] }
  $color = switch ($health) {
    "running"  { [System.Drawing.Color]::FromArgb(22, 163, 74) }
    "degraded" { [System.Drawing.Color]::FromArgb(217, 119, 6) }
    "error"    { [System.Drawing.Color]::FromArgb(220, 38, 38) }
    default    { [System.Drawing.Color]::FromArgb(107, 114, 128) }
  }
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($script:brand, 0, 0, 16, 16)
  # Health badge in the lower right corner.
  $brush = New-Object System.Drawing.SolidBrush $color
  $badgePen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 1
  $g.FillEllipse($brush, 9.5, 9.5, 6, 6)
  $g.DrawEllipse($badgePen, 9.5, 9.5, 6, 6)
  $hIcon = $bmp.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hIcon)
  $brush.Dispose(); $badgePen.Dispose(); $g.Dispose(); $bmp.Dispose()
  $script:iconCache[$health] = $icon
  return $icon
}

function Send-Action([string]$act) {
  [Console]::Out.WriteLine(('{"action":"' + $act + '"}'))
  [Console]::Out.Flush()
}

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = Get-StatusIcon "running"
$notify.Text = "GBrain-Dock"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$labels = [Environment]::GetEnvironmentVariable("GBRAIN_DOCK_TRAY_LABELS") | ConvertFrom-Json
$miOpen = $menu.Items.Add([string]$labels.open)
$miOpen.Font = New-Object System.Drawing.Font($miOpen.Font, [System.Drawing.FontStyle]::Bold)
$menu.Items.Add("-") | Out-Null
$miRestart = $menu.Items.Add([string]$labels.restart)
$miAutostart = $menu.Items.Add([string]$labels.autostart)
$miFeedback = $menu.Items.Add([string]$labels.feedback)
$menu.Items.Add("-") | Out-Null
$miQuit = $menu.Items.Add([string]$labels.quit)

$miOpen.Add_Click({ Send-Action "open_ui" })
# One left click opens the management window (a second click only brings it to the front); right click shows the menu.
$notify.Add_MouseClick({ param($sender, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send-Action "open_ui" } })
$notify.Add_BalloonTipClicked({ Send-Action "open_ui" })
$miRestart.Add_Click({ Send-Action "restart" })
$miAutostart.Add_Click({ Send-Action "toggle_autostart" })
# The server re-reads the real state each time the menu opens; the check mark follows while the menu is shown.
$menu.Add_Opening({ Send-Action "menu_opening" })
$miFeedback.Add_Click({ Send-Action "feedback" })
$miQuit.Add_Click({
  Send-Action "quit"
  $notify.Visible = $false
  $notify.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

$notify.ContextMenuStrip = $menu

# stdin is read on a background thread into a queue that the UI timer drains. Console.In.ReadLineAsync blocks the
# calling thread on .NET Framework (PowerShell 5), and a PowerShell script block on another thread has no runspace.
Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Threading;
public static class TrayInput {
  public static readonly ConcurrentQueue<string> Lines = new ConcurrentQueue<string>();
  public static volatile bool Closed;
  public static void Start() {
    var reader = new Thread(() => {
      try {
        string line;
        while ((line = Console.In.ReadLine()) != null) Lines.Enqueue(line);
      } catch (Exception) {
        // A broken pipe ends input the same way as end of stream.
      }
      Closed = true;
    });
    reader.IsBackground = true;
    reader.Start();
  }
}
"@
[TrayInput]::Start()

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 150
$timer.Add_Tick({
  $raw = $null
  while ([TrayInput]::Lines.TryDequeue([ref]$raw)) {
    try {
      $message = $raw | ConvertFrom-Json
      if ($message.type -eq "quit") {
        $notify.Visible = $false
        $notify.Dispose()
        [System.Windows.Forms.Application]::Exit()
        return
      }
      if ($message.type -eq "balloon") {
        $notify.ShowBalloonTip(10000, [string]$message.title, [string]$message.text, [System.Windows.Forms.ToolTipIcon]::Info)
      }
      if ($message.type -eq "state") {
        $notify.Icon = Get-StatusIcon ([string]$message.health)
        if ($null -ne $message.autostart) { $miAutostart.Checked = [bool]$message.autostart }
        if ($message.tooltip) {
          $tooltip = [string]$message.tooltip
          if ($tooltip.Length -gt 63) { $tooltip = $tooltip.Substring(0, 63) }
          $notify.Text = $tooltip
        }
      }
    } catch {
      # Skip a malformed line so one bad message does not stop the tray loop.
    }
  }
  if ([TrayInput]::Closed -and [TrayInput]::Lines.IsEmpty) {
    # serve closed the pipe: it stopped, so the icon goes too.
    $notify.Visible = $false
    $notify.Dispose()
    [System.Windows.Forms.Application]::Exit()
  }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

/** Parses one stdout line of the tray helper; null for anything that is not a known action. */
export function parseTrayLine(line: string): TrayAction | null {
  try {
    const message = JSON.parse(line) as { action?: unknown };
    return TRAY_ACTIONS.find((action) => action === message.action) ?? null;
  } catch {
    // Not JSON (for example PowerShell noise on stdout): not an action.
    return null;
  }
}

/** Passes each action line the helper prints to onAction until its stdout closes. */
async function forwardTrayActions(stdout: ReadableStream<Uint8Array>, onAction: TrayOptions["onAction"]): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for await (const chunk of stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf("\n")) >= 0) {
        const action = parseTrayLine(buffer.slice(0, newlineIndex).trim());
        buffer = buffer.slice(newlineIndex + 1);
        if (action) await onAction(action);
      }
    }
  } catch {
    // The stream closes when the helper exits; an onAction failure also ends forwarding.
  }
}

/**
 * Starts the tray icon as a PowerShell WinForms NotifyIcon child (inline -EncodedCommand); a no-op handle off Windows.
 * windowsHide gives the child its own hidden console instead of sharing (and hiding) the parent's.
 */
export function startTray(opts: TrayOptions): TrayHandle {
  if (process.platform !== "win32") {
    return { update: () => {}, notify: () => {}, stop: () => {}, exited: Promise.resolve() };
  }

  const encoded = Buffer.from(PS_SCRIPT, "utf16le").toString("base64");
  const child = Bun.spawn(
    ["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore", windowsHide: true, env: { ...process.env, GBRAIN_DOCK_TRAY_LABELS: JSON.stringify(TRAY_LABELS), GBRAIN_DOCK_TRAY_ICON: BRAND_PNG_BASE64[32] } },
  );

  const sendLine = (payload: unknown) => {
    try {
      child.stdin.write(JSON.stringify(payload) + "\n");
      void child.stdin.flush();
    } catch {
      // Child already exited.
    }
  };

  sendLine({ type: "state", health: opts.initialHealth ?? "stopped", tooltip: opts.initialTooltip ?? DISPLAY_NAME, autostart: opts.initialAutostart });

  void forwardTrayActions(child.stdout, opts.onAction);

  return {
    update: (state) => sendLine({ type: "state", ...state }),
    notify: (title, text) => sendLine({ type: "balloon", title, text }),
    stop: () => {
      sendLine({ type: "quit" });
      try {
        child.stdin.end();
      } catch {
        // Already closed.
      }
      // Give the helper a moment to remove its icon; a killed NotifyIcon leaves a ghost icon until hovered.
      setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Already terminated.
        }
      }, 2000).unref?.();
    },
    exited: child.exited.then(() => undefined),
  };
}
