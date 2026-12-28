# Drives a Windows desktop window for the removal test (scripts/e2e-removal.ts): UI Automation, mouse clicks, screenshots.
#   shot <png>                         screenshot of the whole screen
#   wait <window-name-pattern> <sec>   exit 0 when a top-level window with that name shows, else exit 1
#   list <window-name-pattern>         names of the controls in the window (one per line, evidence for the log)
#   value <window-pattern> <control-name-pattern>   text typed in the first control whose name matches (an address bar)
#   click <window-pattern> <control-name-pattern>   click the center of the first control whose name matches
#   doubleclick <window-pattern> <control-name-pattern>
#   gone <window-pattern> <sec>        exit 0 when no such window is left
param([string]$Command, [string]$A, [string]$B)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Native {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
'@
[void][Native]::SetProcessDPIAware()
$root = [System.Windows.Automation.AutomationElement]::RootElement

function Find-Window([string]$pattern) {
  foreach ($w in $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($w.Current.Name -like $pattern) { return $w }
  }
  return $null
}
function Find-Control($window, [string]$pattern) {
  foreach ($c in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($c.Current.Name -like $pattern -and -not $c.Current.IsOffscreen) { return $c }
  }
  return $null
}

switch ($Command) {
  'shot' {
    $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bitmap.Save($A, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose(); $bitmap.Dispose()
  }
  'wait' {
    for ($i = 0; $i -lt ([int]$B * 2); $i++) { if (Find-Window $A) { exit 0 }; Start-Sleep -Milliseconds 500 }
    exit 1
  }
  'gone' {
    for ($i = 0; $i -lt ([int]$B * 2); $i++) { if (-not (Find-Window $A)) { exit 0 }; Start-Sleep -Milliseconds 500 }
    exit 1
  }
  'list' {
    $window = Find-Window $A
    if (-not $window) { exit 1 }
    foreach ($c in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($c.Current.Name) { Write-Output ("{0}`t{1}" -f $c.Current.ControlType.ProgrammaticName, $c.Current.Name) }
    }
  }
  'value' {
    $window = Find-Window $A
    if (-not $window) { exit 1 }
    foreach ($c in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
      $pattern = $null
      if ($c.Current.Name -like $B -and $c.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { Write-Output $pattern.Current.Value; exit 0 }
    }
    exit 1
  }
  'click' {
    $window = Find-Window $A
    if (-not $window) { Write-Error "no window $A"; exit 1 }
    $control = Find-Control $window $B
    if (-not $control) { Write-Error "no control $B in $A"; exit 1 }
    $r = $control.Current.BoundingRectangle
    [void][Native]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
    Start-Sleep -Milliseconds 200
    [Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); [Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  }
  'doubleclick' {
    $window = Find-Window $A
    if (-not $window) { Write-Error "no window $A"; exit 1 }
    $control = Find-Control $window $B
    if (-not $control) { Write-Error "no control $B in $A"; exit 1 }
    $r = $control.Current.BoundingRectangle
    [void][Native]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
    Start-Sleep -Milliseconds 200
    foreach ($n in 1..2) { [Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); [Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80 }
  }
  default { Write-Error "unknown command $Command"; exit 2 }
}
