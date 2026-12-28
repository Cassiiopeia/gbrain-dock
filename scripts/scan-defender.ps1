# Microsoft Defender 사용자 지정 검사: 서명 갱신 > 파일별 검사 > 결과 보고. Windows 러너 전용.
#   scripts/scan-defender.ps1 -Directory <files> -ReportPath <txt> [-IncludeEicarTest]
# 보고 줄 형식: defender|<파일>|clean|detected|not_checked|<위협 이름 또는 사유>
# 위협이 하나라도 있으면 종료 코드 1. 검사하지 못한 파일은 not_checked 로 적고 clean 으로 세지 않는다.
param(
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][string]$ReportPath,
  [switch]$IncludeEicarTest
)
$ErrorActionPreference = 'Stop'
$reportLines = New-Object System.Collections.Generic.List[string]

function Add-Result([string]$File, [string]$Status, [string]$Detail) {
  $reportLines.Add("defender|$File|$Status|$Detail")
  Write-Host "defender $File : $Status $Detail"
}

# MpCmdRun 위치: 최신 Platform 폴더 우선, 없으면 Program Files
$platformRoot = Join-Path $env:ProgramData 'Microsoft\Windows Defender\Platform'
$mpCmdRun = $null
if (Test-Path $platformRoot) {
  $newest = Get-ChildItem $platformRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1
  if ($newest) { $candidate = Join-Path $newest.FullName 'MpCmdRun.exe'; if (Test-Path $candidate) { $mpCmdRun = $candidate } }
}
if (-not $mpCmdRun) { $candidate = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'; if (Test-Path $candidate) { $mpCmdRun = $candidate } }

# 검사 대상 복사: 러너의 Defender 제외 경로 밖(시스템 드라이브)에서 검사
$scanDirectory = Join-Path $env:SystemDrive 'scan-input'
if (Test-Path $scanDirectory) { Remove-Item $scanDirectory -Recurse -Force }
New-Item -ItemType Directory -Path $scanDirectory | Out-Null
$sourceFiles = Get-ChildItem $Directory -File | Where-Object { $_.Extension -in '.exe', '.msi' }
foreach ($file in $sourceFiles) { Copy-Item $file.FullName $scanDirectory }

$isScannerReady = $false
$notReadyReason = ''
if (-not $mpCmdRun) {
  $notReadyReason = 'MpCmdRun.exe not found on this runner'
} else {
  # 러너에 따라 Defender 서비스가 꺼져 있다 (0x800106ba): 켜고 최대 2분 기다린다
  for ($attempt = 1; $attempt -le 8; $attempt++) {
    $service = Get-Service WinDefend -ErrorAction SilentlyContinue
    if ($service -and $service.Status -eq 'Running') { try { $null = Get-MpComputerStatus; break } catch { } }
    Write-Host "Defender service not ready (attempt $attempt): $($service.Status)"
    try { Start-Service WinDefend -ErrorAction Stop } catch { Write-Host "Start-Service WinDefend: $($_.Exception.Message)" }
    Start-Sleep -Seconds 15
  }
  try {
    $status = Get-MpComputerStatus
    Write-Host "Defender engine $($status.AMEngineVersion), signatures before update $($status.AntivirusSignatureVersion) from $($status.AntivirusSignatureLastUpdated)"
    Write-Host ("Defender exclusion paths: " + ((Get-MpPreference).ExclusionPath -join '; '))
    & $mpCmdRun -SignatureUpdate | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "signature update exit code $LASTEXITCODE" }
    $status = Get-MpComputerStatus
    Write-Host "Defender signatures after update $($status.AntivirusSignatureVersion) from $($status.AntivirusSignatureLastUpdated)"
    $isScannerReady = $status.AMServiceEnabled
    if (-not $isScannerReady) { $notReadyReason = 'Defender antimalware service is not enabled' }
  } catch {
    $notReadyReason = "Defender not ready: $($_.Exception.Message)"
  }
}

# 자가 검증: EICAR 시험 문자열(해가 없는 표준 시험 파일)을 런타임에 만든다 (저장소에는 한 덩어리로 두지 않음)
if ($IncludeEicarTest) {
  $eicarText = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
  try {
    Set-Content -Path (Join-Path $scanDirectory 'eicar-test.com') -Value $eicarText -NoNewline
  } catch {
    # 쓰는 순간 실시간 보호가 막으면 그 자체가 탐지
    Add-Result 'eicar-test.com' 'detected' 'blocked by real-time protection on write (EICAR test string)'
  }
}

$hasDetection = $false
foreach ($file in Get-ChildItem $scanDirectory -File) {
  if (-not $isScannerReady) { Add-Result $file.Name 'not_checked' $notReadyReason; continue }
  $output = & $mpCmdRun -Scan -ScanType 3 -File $file.FullName -DisableRemediation 2>&1 | Out-String
  $exitCode = $LASTEXITCODE
  if ($exitCode -eq 0) {
    Add-Result $file.Name 'clean' 'MpCmdRun exit 0'
  } elseif ($exitCode -eq 2) {
    $hasDetection = $true
    # 위협 이름: 탐지 기록에서 이 파일의 마지막 항목
    $threatName = ''
    $detection = Get-MpThreatDetection | Where-Object { $_.Resources -match [regex]::Escape($file.Name) } | Select-Object -Last 1
    if ($detection) { $threatName = (Get-MpThreat -ThreatID $detection.ThreatID).ThreatName }
    if (-not $threatName) { $threatName = (($output -split "`n" | Where-Object { $_ -match 'Threat|found' } | Select-Object -First 1) -as [string]).Trim() }
    Add-Result $file.Name 'detected' $threatName
  } else {
    Add-Result $file.Name 'not_checked' "MpCmdRun exit $exitCode"
  }
}
# 검사 중 실시간 보호가 파일을 지운 경우 (복사본이 사라짐)
foreach ($file in $sourceFiles) {
  if (-not (Test-Path (Join-Path $scanDirectory $file.Name))) { $hasDetection = $true; Add-Result $file.Name 'detected' 'file removed by Defender real-time protection' }
}

$reportLines | Set-Content -Path $ReportPath
if ($hasDetection) { exit 1 }
exit 0
