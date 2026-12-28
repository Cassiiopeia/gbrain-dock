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
  [StructLayout(LayoutKind.Sequential)] public struct Place { public int X; public int Y; }
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromPoint(Place at, [MarshalAs(UnmanagedType.IDispatch)] out object item, out object child);
  // "role|name" of what shows at a place on the screen. A role of 12 is a menu item
  public static string At(int x, int y) {
    object item, child;
    int result = AccessibleObjectFromPoint(new Place { X = x, Y = y }, out item, out child);
    if (result != 0 || item == null) return "nothing|" + result.ToString("x");
    Func<string, object> read = what => item.GetType().InvokeMember(what, System.Reflection.BindingFlags.GetProperty, null, item, new object[] { child });
    return read("accRole") + "|" + read("accName");
  }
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
  $role, $name = [Native]::At($at.X - 70, $at.Y - $up) -split '\|', 2
  if ($role -ne '12') { [Console]::Error.WriteLine("at $up : $role $name") }
  elseif ($seen -notcontains $name) { $seen += $name; Write-Output $name }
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
