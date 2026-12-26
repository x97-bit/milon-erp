# Windows PowerShell 5.1+; no install, signing, services, SQL, firewall changes or cleanup.
[CmdletBinding()]
param(
  [ValidateSet('Prepare','Launch')][string]$Action = 'Prepare',
  [Parameter(Mandatory=$true)][string]$Root,
  [string]$RunId,
  [string]$Origin,
  [string]$DatabaseId,
  [string]$RestoreDatabaseId,
  [string]$ElectronExecutable,
  [switch]$Run,
  [switch]$ForceCloseAtPrompt,
  [string]$Consent
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Assert-DirectPath([string]$Location) {
  if (-not [IO.Path]::IsPathRooted($Location) -or $Location.StartsWith('\\')) { throw 'Use an explicit local absolute path, never UNC.' }
  $full = [IO.Path]::GetFullPath($Location)
  $item = Get-Item -LiteralPath $full -Force
  if (-not $item.PSIsContainer -or $full.TrimEnd('\') -eq [IO.Path]::GetPathRoot($full).TrimEnd('\')) { throw 'Use a pre-created ordinary disposable directory, never a drive root.' }
  while ($null -ne $item) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Links/junctions anywhere in the root path are forbidden.' }
    $item = $item.Parent
  }
  return $full
}
if ($env:OS -ne 'Windows_NT') { throw 'Windows acceptance only.' }
$Root = Assert-DirectPath $Root
$markerPath = Join-Path $Root 'XM-V4-DISPOSABLE.json'
if ($Action -eq 'Prepare') {
  if ($Consent -cne 'ISOLATED-SYNTHETIC-ONLY') { throw 'Explicit isolation/data-owner consent required.' }
  if (@(Get-ChildItem -LiteralPath $Root -Force).Count -ne 0) { throw 'Prepare requires an entirely empty, pre-created root; no reuse or cleanup.' }
  if ($RunId -notmatch '^[A-Za-z0-9._+-]{1,128}$') { throw 'Public run ID required; never credentials.' }
  if ($DatabaseId -notmatch '^xm_v4desktop_[A-Za-z0-9_]{1,64}$' -or $RestoreDatabaseId -notmatch '^xm_v4desktop_[A-Za-z0-9_]{1,64}$' -or $DatabaseId -ceq $RestoreDatabaseId) { throw 'Distinct dedicated synthetic source and empty restore database identifiers required.' }
  $uri = [Uri]$Origin
  if ($uri.Scheme -cne 'http' -or $uri.Host -cne '127.0.0.1' -or $uri.Port -lt 1024 -or $uri.UserInfo -or $uri.AbsolutePath -cne '/' -or $uri.Query -or $uri.Fragment -or $Origin -cne $uri.GetLeftPart([UriPartial]::Authority)) { throw 'Explicit http://127.0.0.1:<unprivileged-port> only; no production/credentials/path.' }
  $marker = [ordered]@{ format='xm-v4desktop-isolation-v1'; runId=$RunId; origin=$Origin; isolatedBackend=$true; syntheticDataOnly=$true; databaseId=$DatabaseId; restoreDatabaseId=$RestoreDatabaseId }
  $bytes = [Text.Encoding]::UTF8.GetBytes(($marker | ConvertTo-Json -Compress) + "`n")
  $stream = [IO.File]::Open($markerPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  Write-Output 'Prepared declaration only. No native/backend/SQL/printing/restore test was run.'
  return
}
if (-not $Run -or $Consent -cne 'LAUNCH-ISOLATED-NATIVE') { throw 'Launch requires -Run and exact explicit consent.' }
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
if ($marker.format -cne 'xm-v4desktop-isolation-v1' -or -not $marker.isolatedBackend -or -not $marker.syntheticDataOnly) { throw 'Invalid isolation marker; main process independently validates it before startup.' }
if (@(Get-ChildItem -LiteralPath $Root -Force | Where-Object { $_.Name -notin @('XM-V4-DISPOSABLE.json','user-data','startup.json') }).Count -ne 0) { throw 'Unowned root content denied.' }
if (-not [IO.Path]::IsPathRooted($ElectronExecutable) -or $ElectronExecutable.StartsWith('\\')) { throw 'Explicit previously installed local Electron runtime executable required; no download fallback.' }
$binary = Get-Item -LiteralPath $ElectronExecutable -Force
if ($binary.PSIsContainer -or ($binary.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $binary.Name -ine 'electron.exe') { throw 'Use the approved installed Electron runtime, not an ERP production executable or installer.' }
$main = Join-Path $PSScriptRoot 'main.cjs'
$source = Get-Content -LiteralPath $main -Raw
if (-not $source.Contains("require('./v4desktop-isolation.cjs').configure(app, process.env)") -or -not $source.Contains('nativeAcceptance.installNetworkIsolation(session.defaultSession)')) { throw 'This source entry does not contain the reviewed isolation integration.' }
if ((Get-Item -LiteralPath $main -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Indirect source entry denied.' }
$names = @('XM_V4_DESKTOP_ACCEPTANCE','XM_V4_DESKTOP_ROOT','NODE_ENV','NODE_OPTIONS','ELECTRON_RUN_AS_NODE','ELECTRON_EXTRA_LAUNCH_ARGS','ELECTRON_ENABLE_LOGGING','ELECTRON_ENABLE_STACK_DUMPING')
$old = @{}
foreach ($name in $names) { $old[$name] = [Environment]::GetEnvironmentVariable($name,'Process'); [Environment]::SetEnvironmentVariable($name,$null,'Process') }
try {
  $env:XM_V4_DESKTOP_ACCEPTANCE = '1'; $env:XM_V4_DESKTOP_ROOT = $Root; $env:NODE_ENV = 'production'
  # Pass only the reviewed entry file. No shell expression or user-supplied Chromium switches.
  $process = Start-Process -FilePath $binary.FullName -ArgumentList ('"' + $main + '"') -WorkingDirectory $PSScriptRoot -PassThru
} finally { foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$old[$name],'Process') } }
$ownedId = $process.Id; $ownedStarted = $process.StartTime.ToUniversalTime().Ticks
function Assert-OwnedProcess {
  $current = Get-Process -Id $ownedId -ErrorAction Stop
  if ($current.StartTime.ToUniversalTime().Ticks -ne $ownedStarted -or $current.Path -ine $binary.FullName) { throw 'PID/image/start-time ownership mismatch: never terminate this process.' }
  return $current
}
Write-Output ('Owned Electron PID: ' + $ownedId + '; run: ' + $marker.runId + '. No financial success is implied.')
if ($ForceCloseAtPrompt) {
  Write-Output 'Coordinate with the isolated backend reviewer first. Do NOT infer commit timing from a sleep or spinner.'
  $answer = Read-Host ('At the verified BEFORE-COMMIT or AFTER-COMMIT barrier only, type KILL-' + $marker.runId)
  if ($answer -ceq ('KILL-' + $marker.runId)) {
    $current = Assert-OwnedProcess
    $current.Kill() # Exact spawned root process only; never a PID tree or process-name kill.
    if (-not $current.WaitForExit(10000)) { throw 'Owned process exit unconfirmed; inspect without a broad kill.' }
    Write-Output 'Owned process forcibly closed. Financial/draft/receipt outcome remains UNCONFIRMED pending independent reconciliation.'
  } else { Write-Output 'No forced close performed; use the normal application close command.' }
}
# Do not clean files, stop services, mutate network settings or terminate unrelated processes.
