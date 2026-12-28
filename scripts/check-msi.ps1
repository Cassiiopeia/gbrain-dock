# Installs, upgrades and removes the Windows package silently as SYSTEM, the way a software distribution tool does, and checks
# what is on the computer after each step. Changes this computer: for a throwaway Windows machine (a CI runner), as administrator.
#   scripts/check-msi.ps1 -Previous <older msi> -Package <newer msi> -Version <x.y.z of the newer> [-AsPerson] [-Logs <folder>]
# -AsPerson also does the part of the person who uses the computer: the silent setup, a start, a start after the upgrade.
param(
  [Parameter(Mandatory)][string]$Previous,
  [Parameter(Mandatory)][string]$Package,
  [Parameter(Mandatory)][string]$Version,
  [switch]$AsPerson,
  [string]$Logs = 'msi-logs'
)
$ErrorActionPreference = 'Stop'
$failures = 0
$program = Join-Path $env:ProgramFiles 'GBrain-Dock\gbrain-dock.exe'
$entryForAll = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\GBrain-Dock.lnk'
$entryOfPerson = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\GBrain-Dock.lnk'
$personCopy = Join-Path $env:LOCALAPPDATA 'gbrain-dock\gbrain-dock.exe'
New-Item -ItemType Directory -Force $Logs | Out-Null
$Logs = (Resolve-Path $Logs).Path
$Previous = (Resolve-Path $Previous).Path
$Package = (Resolve-Path $Package).Path

function Check([string]$What, [bool]$IsTrue) {
  if ($IsTrue) { Write-Host "    ok  $What" } else { Write-Host "    FAILED  $What"; $script:failures++ }
}

# msiexec under the SYSTEM account, no window. Returns its exit code (0: done, 3010: done, restart wanted).
function Invoke-Msi([string]$Label, [string]$Arguments) {
  $name = "gbrain-dock-msi-$Label"
  $log = Join-Path $Logs "$Label.log"
  $action = New-ScheduledTaskAction -Execute 'msiexec.exe' -Argument "$Arguments /qn /norestart /l*v `"$log`""
  Register-ScheduledTask -TaskName $name -Action $action -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
  Start-ScheduledTask -TaskName $name
  $deadline = (Get-Date).AddMinutes(5)
  # 267009: running, 267011: not started yet
  do { Start-Sleep -Seconds 1; $code = (Get-ScheduledTaskInfo -TaskName $name).LastTaskResult } while (($code -eq 267009 -or $code -eq 267011) -and (Get-Date) -lt $deadline)
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  Write-Host "  msiexec $Arguments /qn (as SYSTEM): exit code $code"
  return $code
}

function Get-InstalledPackage {
  Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -like 'GBrain-Dock*' }
}

# The program is a window program: PowerShell does not wait for it by itself. Only this process is waited for, not what it starts.
function Invoke-Program([string]$Exe, [string[]]$Arguments, [int]$Minutes = 3) {
  $outFile = Join-Path $Logs 'program-output.txt'
  $options = @{ FilePath = $Exe; PassThru = $true; RedirectStandardOutput = $outFile }
  if ($Arguments.Count -gt 0) { $options.ArgumentList = $Arguments }
  $process = Start-Process @options
  $null = $process.Handle
  if (-not $process.WaitForExit($Minutes * 60000)) { $process.Kill(); throw "$Exe $Arguments did not end in $Minutes minutes" }
  return [pscustomobject]@{ Code = $process.ExitCode; Text = (Get-Content $outFile -Raw) }
}

function Get-ProgramVersion([string]$Exe) { return (Invoke-Program $Exe @('version')).Text }

Write-Host '=== before'
Check 'no program and no entry on this computer' (-not (Test-Path $program) -and -not (Get-InstalledPackage))

Write-Host '=== install'
Check 'the installation succeeds without a window' ((Invoke-Msi 'install' "/i `"$Previous`"") -eq 0)
Check "the program is in Program Files" (Test-Path $program)
Check 'one Start menu entry for everyone' (Test-Path $entryForAll)
$installed = @(Get-InstalledPackage)
Check "one entry in the list of installed programs ($($installed.DisplayName) $($installed.DisplayVersion))" ($installed.Count -eq 1)
$people = Get-Acl (Split-Path $program) | ForEach-Object { $_.Access } | Where-Object { $_.IdentityReference -match 'Users' -and $_.FileSystemRights -match 'Write|Modify|FullControl' }
Check 'ordinary users cannot change the program' (-not $people)
Check 'nothing was made for the person yet' (-not (Test-Path $personCopy))

if ($AsPerson) {
  Write-Host '=== the person: silent setup and a start'
  $setup = Invoke-Program $program @('setup', '--apply', '--silent') 20
  Write-Host ($setup.Text.Substring(0, [Math]::Min(600, $setup.Text.Length)))
  Check "gbrain-dock setup --apply --silent ends well (exit code $($setup.Code))" ($setup.Code -eq 0)
  $env:GBRAIN_DOCK_OPEN_URL_LOG = Join-Path $Logs 'opened.txt'
  $start = Invoke-Program $program @()
  Check "the program starts (exit code $($start.Code))" ($start.Code -eq 0)
  Check "the person has a working copy: $((Get-ProgramVersion $personCopy).Trim() -replace '\s+', ' ')" (Test-Path $personCopy)
  Start-Sleep -Seconds 15
  Check 'no second Start menu entry for the person' (-not (Test-Path $entryOfPerson))
}

Write-Host '=== upgrade'
Check 'the upgrade succeeds without a window' ((Invoke-Msi 'upgrade' "/i `"$Package`"") -eq 0)
$installed = @(Get-InstalledPackage)
Check "still one entry, now the new version ($($installed.DisplayVersion))" ($installed.Count -eq 1 -and $installed[0].DisplayVersion -eq $Version)
Check "the program in Program Files says $Version" ((Get-ProgramVersion $program) -match [regex]::Escape($Version))
Check 'an older package is refused' ((Invoke-Msi 'downgrade' "/i `"$Previous`"") -eq 1603)

if ($AsPerson) {
  Write-Host '=== the person: a start after the upgrade'
  $start = Invoke-Program $program @()
  Check "the program starts (exit code $($start.Code))" ($start.Code -eq 0)
  Check "the person's copy says $Version" ((Get-ProgramVersion $personCopy) -match [regex]::Escape($Version))
}

Write-Host '=== remove'
$product = @(Get-InstalledPackage)[0].PSChildName
Check 'the removal succeeds without a window' ((Invoke-Msi 'remove' "/x $product") -eq 0)
Check 'the program folder is gone' (-not (Test-Path (Split-Path $program)))
Check 'the Start menu entry is gone' (-not (Test-Path $entryForAll))
Check 'the entry in the list is gone' (-not (Get-InstalledPackage))
if ($AsPerson) {
  Check "the person's copy and brain stay" ((Test-Path $personCopy) -and (Test-Path (Join-Path $env:USERPROFILE '.gbrain')))
  $doctor = Invoke-Program $personCopy @('doctor')
  Check "doctor passes on the person's copy (exit code $($doctor.Code))" ($doctor.Code -eq 0)
}

if ($failures -gt 0) { Write-Host "FAIL: $failures"; exit 1 }
Write-Host 'PASS'
exit 0
