# Opens the tray icon's menu with a right click, prints its items one per line, saves a picture and closes it (scripts/e2e-tray-language.ts).
param([string]$Tooltip, [string]$Picture)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing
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
$everything = [System.Windows.Automation.Condition]::TrueCondition

function Click-At($control, [uint32]$down, [uint32]$up) {
  $r = $control.Current.BoundingRectangle
  [void][Native]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
  Start-Sleep -Milliseconds 300
  [Native]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); [Native]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
}
# The taskbar and the flyout with the hidden icons are windows of their own
function Find-Button([string]$pattern) {
  foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $everything)) {
    if ($window.Current.ClassName -notmatch 'Shell_TrayWnd|Overflow') { continue }
    foreach ($c in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $everything)) {
      if ($c.Current.Name -like $pattern -and -not $c.Current.IsOffscreen -and $c.Current.BoundingRectangle.Width -gt 0) { return $c }
    }
  }
  return $null
}

$icon = Find-Button $Tooltip
if (-not $icon) {
  $more = Find-Button '*idden icons*'
  if ($more) { Click-At $more 0x0002 0x0004; Start-Sleep -Seconds 2; $icon = Find-Button $Tooltip }
}
if (-not $icon) {
  foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $everything)) {
    [Console]::Error.WriteLine("window: $($window.Current.ClassName) '$($window.Current.Name)'")
    if ($window.Current.ClassName -match 'Shell_TrayWnd|Overflow') { foreach ($c in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $everything)) { [Console]::Error.WriteLine("  $($c.Current.ClassName) '$($c.Current.Name)'") } }
  }
  exit 1
}
Click-At $icon 0x0008 0x0010
Start-Sleep -Seconds 2
# The menu opens above the pointer and to its left. Its items are read where they show: the menu is no window of its own in the tree
$at = [System.Windows.Forms.Cursor]::Position
$seen = @()
for ($up = 4; $up -lt 220; $up += 6) {
  $c = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point(($at.X - 70), ($at.Y - $up))))
  if ($c.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem -and $seen -notcontains $c.Current.Name) { $seen += $c.Current.Name; Write-Output $c.Current.Name }
  elseif ($c.Current.ControlType -ne [System.Windows.Automation.ControlType]::MenuItem) { [Console]::Error.WriteLine("at $up : $($c.Current.ControlType.ProgrammaticName) $($c.Current.ClassName)") }
}
if ($Picture) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save($Picture, [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose()
}
[System.Windows.Forms.SendKeys]::SendWait('{ESC}{ESC}')
