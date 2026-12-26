# Windows PowerShell 5.1+. Future explicitly authorized lab use only. No installers, SQL, firewall changes or cleanup.
[CmdletBinding()]
param(
  [ValidateSet('Prepare','Run')][string]$Action = 'Prepare',
  [Parameter(Mandatory=$true)][string]$Root,
  [string]$Plan,
  [switch]$Run,
  [string]$Consent,
  [ValidateRange(5,120)][int]$TimeoutSeconds = 30
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Direct([string]$Location, [bool]$Directory) {
  if (-not [IO.Path]::IsPathRooted($Location) -or $Location.StartsWith('\\')) { throw 'Explicit local absolute path required.' }
  $full = [IO.Path]::GetFullPath($Location)
  $item = Get-Item -LiteralPath $full -Force
  if ($item.PSIsContainer -ne $Directory) { throw 'Wrong file type.' }
  $cursor = $item
  while ($null -ne $cursor) {
    if (($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Links/junctions forbidden throughout path.' }
    if ($cursor.PSIsContainer) { $cursor = $cursor.Parent } else { $cursor = $cursor.Directory }
  }
  return $full
}
function Read-Json([string]$File, [int]$Maximum = 65536) {
  $File = Direct $File $false
  if ((Get-Item -LiteralPath $File).Length -gt $Maximum) { throw 'Oversized acceptance message.' }
  return (Get-Content -LiteralPath $File -Raw -Encoding UTF8 | ConvertFrom-Json)
}
function Write-New([string]$File, $Value) {
  $null = Direct ([IO.Path]::GetDirectoryName($File)) $true
  if ([IO.File]::Exists($File)) { throw 'Append-only destination already exists.' }
  $bytes = [Text.Encoding]::UTF8.GetBytes(($Value | ConvertTo-Json -Depth 40 -Compress) + "`n")
  $pending = $File + '.pending'
  $stream = [IO.File]::Open($pending, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  [IO.File]::Move($pending,$File) # Atomic publication, no overwrite; interrupted pending files are retained.
}
function Meta($Value) { return $Value -is [string] -and $Value -cmatch '^[A-Za-z0-9._+-]{1,128}$' }
function Assert-Plan($Value) {
  if ($Value.format -cne 'xm-v5desktop-plan-v1' -or $Value.syntheticDataOnly -ne $true -or
      -not (Meta $Value.storeId) -or $Value.currency -cnotmatch '^[A-Z]{3}$') { throw 'Invalid synthetic plan.' }
  foreach ($key in @('saleMinor','cashMinor','debtMinor','bankMinor','inventoryUnits','allocationMinor')) {
    $number = $Value.expectedEffects.$key
    if ($number -isnot [ValueType] -or $number -ne [Math]::Truncate($number) -or [Math]::Abs($number) -gt 9007199254740991) { throw 'Explicit safe integer financial/inventory expectations required.' }
  }
  if ($Value.expectedEffects.saleMinor -le 0 -or $Value.expectedEffects.inventoryUnits -ge 0 -or
      $Value.expectedEffects.cashMinor -lt 0 -or $Value.expectedEffects.debtMinor -lt 0 -or
      $Value.expectedEffects.bankMinor -lt 0 -or $Value.expectedEffects.allocationMinor -lt 0 -or
      $Value.expectedEffects.saleMinor -ne ($Value.expectedEffects.cashMinor + $Value.expectedEffects.debtMinor + $Value.expectedEffects.bankMinor)) { throw 'Plan must reconcile payment legs and inventory.' }
  foreach ($name in @('draftSelector','operationSelector','submitSelector','retrySelector')) {
    if ($Value.$name -isnot [string] -or $Value.$name -cnotmatch '^(#[A-Za-z][A-Za-z0-9_-]*|\[data-testid="[A-Za-z0-9_-]+"\])$') { throw 'Stable single-ID/testid selectors required.' }
  }
  if (@($Value.seed).Count -gt 20) { throw 'Too many synthetic input steps.' }
  foreach ($step in @($Value.seed)) {
    if ($step.selector -cnotmatch '^(#[A-Za-z][A-Za-z0-9_-]*|\[data-testid="[A-Za-z0-9_-]+"\])$' -or
        $step.value -cnotmatch '^(XM-V5-[A-Za-z0-9 _.-]+|[0-9]{1,8}(\.[0-9]{1,4})?)$') { throw 'Only synthetic labels and numbers may be seeded; credentials forbidden.' }
  }
  if ($Value.PSObject.Properties.Name -contains 'collection') {
    $collection = $Value.collection
    if ($collection.type -cnotin @('debt','installment') -or -not (Meta $collection.accountId)) { throw 'Explicit collection type and owned synthetic account required.' }
    foreach ($key in @('saleMinor','cashMinor','debtMinor','bankMinor','inventoryUnits','allocationMinor')) {
      $number = $collection.expectedEffects.$key
      if ($number -isnot [ValueType] -or $number -ne [Math]::Truncate($number) -or [Math]::Abs($number) -gt 9007199254740991) { throw 'Safe integer collection expectations required.' }
    }
    $received = $collection.expectedEffects.cashMinor + $collection.expectedEffects.bankMinor
    if ($received -le 0 -or $received -gt 9007199254740991 -or $collection.expectedEffects.cashMinor -lt 0 -or $collection.expectedEffects.bankMinor -lt 0 -or
        $collection.expectedEffects.saleMinor -ne 0 -or $collection.expectedEffects.inventoryUnits -ne 0 -or
        $collection.expectedEffects.debtMinor -ne -$received -or $collection.expectedEffects.allocationMinor -ne $received) { throw 'Collection must reduce receivable with no new sale or inventory movement.' }
    foreach ($name in @('navigationSelector','openSelector','draftSelector','operationSelector','submitSelector','retrySelector')) {
      if ($collection.$name -isnot [string] -or $collection.$name -cnotmatch '^(#[A-Za-z][A-Za-z0-9_-]*|\[data-testid="[A-Za-z0-9_-]+"\])$') { throw 'Stable collection selectors required; no POS fallback.' }
    }
    if (@($collection.seed).Count -gt 20) { throw 'Too many collection input steps.' }
    foreach ($step in @($collection.seed)) {
      if ($step.selector -cnotmatch '^(#[A-Za-z][A-Za-z0-9_-]*|\[data-testid="[A-Za-z0-9_-]+"\])$' -or
          $step.value -cnotmatch '^(XM-V5-[A-Za-z0-9 _.-]+|[0-9]{1,8}(\.[0-9]{1,4})?)$') { throw 'Only reviewed synthetic collection labels/numbers allowed.' }
    }
  }
  if (@($Value.releases).Count -ne 2 -or @($Value.webs).Count -ne 2) { throw 'Exactly previous/candidate releases and previous/candidate web builds required.' }
  foreach ($release in @($Value.releases)) {
    $binary = Direct $release.executable $false
    $entry = Direct $release.entry $false
    if ([IO.Path]::GetFileName($binary) -ine 'electron.exe' -or [IO.Path]::GetFileName($entry) -cne 'main.cjs' -or
        $release.executableSha256 -cnotmatch '^[a-f0-9]{64}$' -or $release.entrySha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Previously installed approved Electron runtime and reviewed main entry only.' }
    if ((Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash.ToLowerInvariant() -cne $release.executableSha256 -or
        (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash.ToLowerInvariant() -cne $release.entrySha256) { throw 'Approved artifact digest mismatch.' }
    $source = Get-Content -LiteralPath $entry -Raw
    if (-not $source.Contains("require('./v4desktop-isolation.cjs').configure(app, process.env)") -or
        -not $source.Contains("require('./v5desktop-native.cjs').configure(nativeAcceptance, app, process.env)") -or
        -not $source.Contains('nativeAutomation?.attach(')) { throw 'Entry lacks reviewed V4/V5 integrations; no fallback to production.' }
    foreach ($file in @('contract.cjs','preload.cjs','v4desktop-isolation.cjs','v5desktop-native.cjs','v5desktop-evidence.cjs','compatibility-gates.cjs')) {
      $dependency = Direct (Join-Path ([IO.Path]::GetDirectoryName($entry)) $file) $false
      if ($release.dependencies.$file -cnotmatch '^[a-f0-9]{64}$' -or
          (Get-FileHash -LiteralPath $dependency -Algorithm SHA256).Hash.ToLowerInvariant() -cne $release.dependencies.$file) { throw 'Reviewed dependency digest missing/mismatched.' }
    }
    if (-not (Meta $release.id) -or $release.version -cnotmatch '^\d+\.\d+\.\d+([+-][A-Za-z0-9.-]+)?$') { throw 'Release identity/version required.' }
  }
  foreach ($web in @($Value.webs)) { if (-not (Meta $web.id) -or $web.protocolVersion -ne 1) { throw 'Web identity/protocol required.' } }
  if (@($Value.releases | Select-Object -ExpandProperty id -Unique).Count -ne 2 -or
      @($Value.webs | Select-Object -ExpandProperty id -Unique).Count -ne 2) { throw 'Distinct release/build IDs required.' }
}
if ($env:OS -ne 'Windows_NT') { throw 'Native Windows only; no platform substitution.' }
$Root = Direct $Root $true
if ($Root.TrimEnd('\') -eq [IO.Path]::GetPathRoot($Root).TrimEnd('\')) { throw 'Drive root forbidden.' }
$marker = Read-Json (Join-Path $Root 'XM-V4-DISPOSABLE.json') 4096
if ($marker.format -cne 'xm-v4desktop-isolation-v1' -or $marker.isolatedBackend -ne $true -or $marker.syntheticDataOnly -ne $true -or
    -not (Meta $marker.runId) -or $marker.databaseId -cnotmatch '^xm_v4desktop_[A-Za-z0-9_]{1,51}$' -or
    $marker.restoreDatabaseId -cnotmatch '^xm_v4desktop_[A-Za-z0-9_]{1,51}$' -or $marker.databaseId -ieq $marker.restoreDatabaseId) { throw 'Invalid V4 isolation marker.' }
$uri = [Uri]$marker.origin
if ($uri.Scheme -cne 'http' -or $uri.Host -cne '127.0.0.1' -or $uri.Port -lt 1024 -or $uri.UserInfo -or
    $uri.AbsolutePath -cne '/' -or $uri.Query -or $uri.Fragment -or $marker.origin -cne $uri.GetLeftPart([UriPartial]::Authority)) { throw 'Exact unprivileged loopback HTTP origin required.' }
$control = Join-Path $Root 'automation'
if ($Action -eq 'Prepare') {
  if ($Consent -cne 'PREPARE-ISOLATED-AUTOMATION') { throw 'Explicit preparation consent required.' }
  if (@(Get-ChildItem -LiteralPath $Root -Force | Where-Object { $_.Name -cne 'XM-V4-DISPOSABLE.json' }).Count -ne 0) { throw 'Fresh V4 root required; no reuse or cleanup.' }
  $planValue = Read-Json $Plan
  Assert-Plan $planValue
  $random = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($random) } finally { $rng.Dispose() }
  $nonce = ([BitConverter]::ToString($random)).Replace('-','').ToLowerInvariant()
  $null = [IO.Directory]::CreateDirectory($control)
  Write-New (Join-Path $control 'controller.json') ([ordered]@{format='xm-v5desktop-controller-v1';runId=$marker.runId;nonce=$nonce;syntheticDataOnly=$true})
  Write-New (Join-Path $control 'plan.json') $planValue
  Write-Output 'Prepared append-only controller/plan. No native, financial, hardware, signing or TiDB acceptance executed.'
  return
}
if (-not $Run -or $Consent -cne 'AUTOMATE-ISOLATED-SYNTHETIC') { throw 'Run requires -Run and explicit isolated automation consent.' }
$null = Direct $control $true
$planValue = Read-Json (Join-Path $control 'plan.json')
Assert-Plan $planValue
$config = Read-Json (Join-Path $control 'controller.json') 4096
if ($config.runId -cne $marker.runId -or $config.format -cne 'xm-v5desktop-controller-v1' -or
    $config.nonce -cnotmatch '^[a-f0-9]{64}$' -or $config.syntheticDataOnly -ne $true) { throw 'Invalid controller identity.' }
$controlAllowed = @('controller.json','plan.json')
$v6OwnerPath = Join-Path $control 'v6-controller-owner.json'
if ([IO.File]::Exists($v6OwnerPath)) {
  $v6Owner = Read-Json $v6OwnerPath 4096
  if ($v6Owner.format -cne 'xm-v6external-controller-v1' -or $v6Owner.runId -cne $marker.runId -or
      $v6Owner.nonce -cne $config.nonce -or $v6Owner.adapterSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $v6Owner.accepted -ne $false -or $v6Owner.pid -isnot [ValueType] -or $v6Owner.pid -le 0 -or
      $v6Owner.pid -ne [Math]::Truncate($v6Owner.pid)) { throw 'Invalid opt-in V6 controller ownership.' }
  $controlAllowed += 'v6-controller-owner.json'
}
if (@(Get-ChildItem -LiteralPath $Root -Force | Where-Object { $_.Name -notin @('XM-V4-DISPOSABLE.json','automation') }).Count -ne 0 -or
    @(Get-ChildItem -LiteralPath $control -Force | Where-Object { $_.Name -notin $controlAllowed }).Count -ne 0) { throw 'Run requires untouched prepared root; no resume or evidence overwrite.' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$script:sequence = 1; $script:labSequence = 1; $script:owned = $null; $script:rows = @(); $script:matrix = @()
function Owned {
  if ($null -eq $script:owned) { throw 'No spawned process owned.' }
  $process = Get-Process -Id $script:owned.id -ErrorAction Stop
  if ($process.StartTime.ToUniversalTime().Ticks -ne $script:owned.started -or $process.Path -ine $script:owned.binary) { throw 'PID/image/start-time ownership mismatch.' }
  return $process
}
function Launch($Release, [bool]$Offline = $false) {
  if ($null -ne $script:owned) { throw 'Previous native process still owned.' }
  Assert-Plan $planValue # Rehash all approved artifacts immediately before launch.
  $allowed = @('SystemRoot','WINDIR','COMSPEC','PATH','PATHEXT','SystemDrive','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA')
  $saved = @{}
  foreach ($item in Get-ChildItem Env:) { $saved[$item.Name] = $item.Value; [Environment]::SetEnvironmentVariable($item.Name,$null,'Process') }
  try {
    foreach ($name in $allowed) { if ($saved.ContainsKey($name)) { [Environment]::SetEnvironmentVariable($name,$saved[$name],'Process') } }
    # Disposable OS directories as well as userData/sessionData; never inherit NODE_OPTIONS or credentials.
    $osDirectory = Join-Path $control 'os-env'
    $null = [IO.Directory]::CreateDirectory($osDirectory); $null = Direct $osDirectory $true
    foreach ($name in @('TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA')) { [Environment]::SetEnvironmentVariable($name,$osDirectory,'Process') }
    $env:XM_V4_DESKTOP_ACCEPTANCE='1'; $env:XM_V4_DESKTOP_ROOT=$Root; $env:NODE_ENV='production'
    $env:XM_V5_DESKTOP_AUTOMATION='1'; $env:XM_V5_DESKTOP_CONSENT='AUTOMATE-ISOLATED-SYNTHETIC'
    $env:XM_V5_DESKTOP_START_SEQUENCE=[string]$script:sequence
    if ($Offline) { $env:XM_V5_DESKTOP_NETWORK_OFFLINE='1' }
    $process = Start-Process -FilePath $Release.executable -ArgumentList ('"'+$Release.entry+'"') -WorkingDirectory ([IO.Path]::GetDirectoryName($Release.entry)) -PassThru
  } finally {
    foreach ($item in Get-ChildItem Env:) { [Environment]::SetEnvironmentVariable($item.Name,$null,'Process') }
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name,$saved[$name],'Process') }
  }
  $script:owned = @{id=$process.Id;started=$process.StartTime.ToUniversalTime().Ticks;binary=$Release.executable}
}
function Begin-Command([string]$Verb, $Parameters) {
  $null = Owned
  $number = $script:sequence; $script:sequence++
  Write-New (Join-Path $control ('command.'+$number+'.json')) ([ordered]@{runId=$marker.runId;nonce=$config.nonce;sequence=$number;verb=$Verb;parameters=$Parameters})
  return $number
}
function Await-Command([int]$Number) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $file = Join-Path $control ('result.'+$Number+'.json')
  while (-not [IO.File]::Exists($file)) {
    $null = Owned
    if ($clock.Elapsed.TotalSeconds -ge $TimeoutSeconds) { throw 'Native command timeout: unconfirmed; never retry mutation automatically.' }
    Start-Sleep -Milliseconds 75
  }
  # Native opens CreateNew before fsync. A sharing/partial-read race is not a new command or retry.
  do {
    try { $response = Read-Json $file; break }
    catch { if($clock.Elapsed.TotalSeconds -ge $TimeoutSeconds) { throw }; Start-Sleep -Milliseconds 75 }
  } while($true)
  if ($response.format -cne 'xm-v5desktop-result-v1' -or $response.runId -cne $marker.runId -or $response.nonce -cne $config.nonce -or $response.sequence -ne $Number) { throw 'Foreign/stale native result.' }
  if ($response.PSObject.Properties.Name -contains 'error') { throw 'Native command failed; controller stopped.' }
  return $response.result
}
function Command([string]$Verb, $Parameters = @{}) { return (Await-Command (Begin-Command $Verb $Parameters)) }
function Close-Owned {
  $null = Command 'close'
  $current = Owned
  if (-not $current.WaitForExit(10000)) { throw 'Native close veto/timeout; inspect owned process. No forced cleanup.' }
  $script:owned = $null
}
function Kill-At-VerifiedBarrier($Proof, $Context) {
  if ($Proof.verified -ne $true -or -not (Meta $Proof.observationId) -or -not (Meta $Context.operationId)) { throw 'Verified native barrier required; no sleep/spinner-based kill.' }
  $current = Owned
  $identity = $script:owned
  $current.Kill() # Only exact spawned root process. No tree/name/PID guessing.
  if (-not $current.WaitForExit(10000)) { throw 'Owned interruption exit unconfirmed.' }
  if ($Context.ContainsKey('operationKind') -and $Context.operationKind -ceq 'collection') {
    Write-New (Join-Path $control ('interruption.'+$script:labSequence+'.json')) ([ordered]@{
      format='xm-v6desktop-owned-interruption-v1';runId=$marker.runId;nonce=$config.nonce;operationKind='collection';
      operationId=$Context.operationId;cut=$Context.cut;observationId=$Proof.observationId;exitConfirmed=$true;
      pid=$identity.id;started=[string]$identity.started;binary=$identity.binary
    })
  }
  $script:owned = $null
}
function Lab([string]$Verb, $Context) {
  $number = $script:labSequence; $script:labSequence++
  $requestId = 'lab-'+$number
  $Context.requestId=$requestId
  Write-New (Join-Path $control ('lab.command.'+$number+'.json')) ([ordered]@{format='xm-v5desktop-lab-command-v1';runId=$marker.runId;nonce=$config.nonce;sequence=$number;requestId=$requestId;verb=$Verb;context=$Context})
  $file = Join-Path $control ('lab.result.'+$number+'.json')
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while (-not [IO.File]::Exists($file)) {
    if ($clock.Elapsed.TotalSeconds -ge $TimeoutSeconds) { throw 'BLOCKED_BY_ENVIRONMENT: isolated lab controller unavailable; no SQL fallback.' }
    Start-Sleep -Milliseconds 100
  }
  return @{number=$number;requestId=$requestId}
}
function Context {
  return @{databaseId=$marker.databaseId;restoreDatabaseId=$marker.restoreDatabaseId;storeId=$planValue.storeId;currency=$planValue.currency;expectedEffects=$planValue.expectedEffects}
}
function Verify-Lab([string]$Kind, $Context, [string]$Verb, [string]$Stage='') {
  $lab = Lab $Verb $Context
  return (Command 'verify' @{kind=$Kind;labSequence=$lab.number;context=$Context;stage=$Stage;scenario=$Verb})
}
function Dialog-Button([string]$Mode, [string]$File = '') {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
    $process = Owned
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$process.Id)
    $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$condition)
    foreach ($window in $windows) {
      if ($window.Current.ClassName -ne '#32770') { continue } # Exact owned Windows dialog, never application page/global keystrokes.
      if ($File) {
        $target = Join-Path $control $File
        if ($File -notin @('portable-export.json','recovery.json')) { throw 'Unowned dialog destination.' }
        if ($Mode -eq 'save' -and [IO.File]::Exists($target)) { throw 'Never overwrite a backup.' }
        if ($Mode -eq 'open') { $null = Direct $target $false }
        $id = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'1148')
        $edit = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$id)
        if ($null -eq $edit) { continue }
        $pattern = $null
        if (-not $edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) {
          $editCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
          $edit = $edit.FindFirst([Windows.Automation.TreeScope]::Descendants,$editCondition)
          if ($null -eq $edit -or -not $edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) { continue }
        }
        ([Windows.Automation.ValuePattern]$pattern).SetValue($target)
      }
      $buttonType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
      $buttons = $window.FindAll([Windows.Automation.TreeScope]::Descendants,$buttonType)
      $matches = @()
      foreach ($button in $buttons) {
        $name=$button.Current.Name; $id=$button.Current.AutomationId
        if (($Mode -in @('save','open') -and $id -eq '1') -or
            ($Mode -eq 'cancel' -and ($id -eq '2' -or $name -in @('Cancel','إلغاء'))) -or
            ($Mode -eq 'restore-confirm' -and $name -ceq 'استعادة مستقلة') -or
            ($Mode -eq 'print' -and $name -in @('Print','طباعة'))) { $matches += $button }
      }
      if ($matches.Count -ne 1 -or -not $matches[0].Current.IsEnabled) { continue }
      $invoke = $null
      if ($matches[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
        ([Windows.Automation.InvokePattern]$invoke).Invoke(); return
      }
    }
    Start-Sleep -Milliseconds 100
  }
  throw 'BLOCKED_BY_ENVIRONMENT: owned native dialog UIA pattern unavailable; no fake dialog/printer fallback.'
}
function Row([string]$Id, [string]$Status, [string[]]$Evidence=@()) {
  $script:rows += [ordered]@{id=$Id;status=$Status;automated=($Status -eq 'passed');evidence=$Evidence}
}
function Case([string]$Id, [scriptblock]$Body) {
  try { $observations = @(& $Body | Where-Object { Meta $_ }); if($observations.Count -eq 0) { throw 'Automated observation reference missing.' }; Row $Id 'passed' $observations }
  catch { Row $Id $(if ($_.Exception.Message.StartsWith('BLOCKED_BY_ENVIRONMENT')) {'BLOCKED_BY_ENVIRONMENT'} else {'failed'}) @(); Write-Output ($Id+': '+$_.Exception.Message) }
}
try {
  $candidate=$planValue.releases[1]
  Launch $candidate
  $context=Context
  $attest=Verify-Lab 'attest' $context 'attest-isolation'
  if ($attest.verified -ne $true) { throw 'BLOCKED_BY_ENVIRONMENT: backend identity/exclusive synthetic isolation not verified.' }
  $switch=Verify-Lab 'attest' (Context) 'select-web-candidate'
  if ($switch.verified -ne $true) { throw 'Lab did not verify candidate web switch.' }
  $null=Command 'network' @{offline=$false}
  Case 'native-startup' {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do { $info=Command 'inspect'; if($info.bridge.webBuildId -ceq $planValue.webs[1].id -and $info.bridge.shellVersion -ceq $candidate.version -and $info.bridge.negotiatedCapabilities.Count -ge 5) { break }; Start-Sleep -Milliseconds 100 } while ($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    if ($info.connection -cne 'app' -or $info.bridge.webBuildId -cne $planValue.webs[1].id -or $info.bridge.shellVersion -cne $candidate.version -or $info.bridge.offlinePosting -ne $false) { throw 'Actual native build/bridge mismatch.' }
    'native-startup-command'
  }
  if(@($script:rows | Where-Object {$_.id -eq 'native-startup' -and $_.status -eq 'passed'}).Count -ne 1) { throw 'Native startup gate failed; POS input denied.' }
  $seenOperations=@()
  foreach ($cut in @('before','after')) {
    $ctx=Context; $ctx.cut=$cut
    $armed=Verify-Lab 'attest' $ctx ('arm-pos-'+$cut)
    if ($armed.verified -ne $true) { throw 'BLOCKED_BY_ENVIRONMENT: safe server commit barrier cannot be armed.' }
    $null=Command 'menu' @{action='new-sale'}
    foreach ($step in @($planValue.seed)) { $null=Command 'fill' @{selector=$step.selector;value=$step.value} }
    $draft=Command 'read' @{selector=$planValue.draftSelector}
    $operation=Command 'read' @{selector=$planValue.operationSelector}
    $ctx.operationId=$operation.value
    if (-not (Meta $ctx.operationId) -or -not $draft.value) { throw 'Persisted original operation ID and synthetic draft required before submit.' }
    if($seenOperations -ccontains $ctx.operationId) { throw 'A new interruption requires a distinct fresh operation ID; resubmission denied.' }
    $seenOperations += $ctx.operationId
    $null=Command 'flush'
    $null=Command 'click' @{selector=$planValue.submitSelector}
    $barrier=Verify-Lab 'barrier' $ctx ('await-pos-'+$cut+'-barrier')
    if ($barrier.verified -ne $true) { throw 'Unsafe/unconfirmed barrier; interruption denied.' }
    $ctx.receiptId=$barrier.receiptId
    Kill-At-VerifiedBarrier $barrier $ctx
    Row ('pos-'+$cut+'-interruption') 'passed' @($barrier.observationId)
    Launch $candidate
    $released=Verify-Lab 'attest' $ctx 'release-pos-barrier'
    if ($released.verified -ne $true) { throw 'Barrier release unconfirmed; no retry.' }
    Case ('pos-'+$cut+'-recovery') {
      $clock=[Diagnostics.Stopwatch]::StartNew()
      do { $native=Command 'inspect'; if($native.connection -eq 'app' -and $native.bridge.webBuildId) { break }; Start-Sleep -Milliseconds 100 } while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
      if ($native.connection -cne 'app' -or $native.bridge.webBuildId -cne $planValue.webs[1].id -or
          $native.bridge.shellVersion -cne $candidate.version -or $native.bridge.offlinePosting -ne $false) { throw 'POS restart application/build unavailable; no retry.' }
      $restored=Command 'read' @{selector=$planValue.draftSelector}
      $identity=Command 'read' @{selector=$planValue.operationSelector}
      if($restored.value -cne $draft.value -or $identity.value -cne $ctx.operationId) { throw 'Original draft/ID lost across native interruption.' }
      $prior=Verify-Lab 'pos' $ctx 'reconcile-pos-before-retry' 'before-retry'
      if($prior.verified -ne $true) { throw 'Independent before-retry reconciliation failed; retry denied.' }
      if($cut -eq 'after') { $ctx.receiptId=$prior.receiptId }
      # This is the single explicit authorized lab retry, never restart auto-posting or an outbox.
      $null=Command 'click' @{selector=$planValue.retrySelector}
      $final=Verify-Lab 'pos' $ctx 'reconcile-pos-after-explicit-retry' 'after-retry'
      if($final.verified -ne $true) { throw 'Independent financial/inventory/receipt reconciliation failed.' }
      $prior.observationId; $final.observationId
    }
    if(@($script:rows | Where-Object {$_.id -eq ('pos-'+$cut+'-recovery') -and $_.status -eq 'passed'}).Count -ne 1) { throw 'POS recovery failed; further mutations denied.' }
  }
  # Collection is a distinct financial workflow: no POS selectors, sale or inventory effects.
  if ($planValue.PSObject.Properties.Name -contains 'collection') {
    $collection=$planValue.collection
    foreach ($cut in @('before','after')) {
      $null=Command 'click' @{selector=$collection.navigationSelector}
      $null=Command 'click' @{selector=$collection.openSelector}
      foreach ($step in @($collection.seed)) { $null=Command 'fill' @{selector=$step.selector;value=$step.value} }
      $draft=Command 'read' @{selector=$collection.draftSelector}
      $operation=Command 'read' @{selector=$collection.operationSelector}
      $ctx=Context; $ctx.operationKind='collection'; $ctx.collectionType=$collection.type; $ctx.accountId=$collection.accountId
      $ctx.expectedEffects=$collection.expectedEffects; $ctx.cut=$cut; $ctx.operationId=$operation.value
      if (-not (Meta $ctx.operationId) -or -not $draft.value -or $seenOperations -ccontains $ctx.operationId) { throw 'Distinct persisted collection draft/ID required; no submit or POS fallback.' }
      $seenOperations += $ctx.operationId
      $armed=Verify-Lab 'attest' $ctx ('arm-collection-'+$cut)
      if ($armed.verified -ne $true) { throw 'BLOCKED_BY_ENVIRONMENT: exclusive collection commit barrier unavailable.' }
      $null=Command 'flush'
      $null=Command 'click' @{selector=$collection.submitSelector}
      $barrier=Verify-Lab 'collection-barrier' $ctx ('await-collection-'+$cut+'-barrier')
      if ($barrier.verified -ne $true) { throw 'Unconfirmed collection barrier; interruption denied.' }
      $ctx.receiptId=$barrier.receiptId
      Kill-At-VerifiedBarrier $barrier $ctx
      Row ('collection-'+$cut+'-interruption') 'passed' @($barrier.observationId)
      Launch $candidate
      $released=Verify-Lab 'attest' $ctx 'release-collection-barrier'
      if ($released.verified -ne $true) { throw 'Collection barrier release unconfirmed; no retry.' }
      Case ('collection-'+$cut+'-recovery') {
        $clock=[Diagnostics.Stopwatch]::StartNew()
        do { $native=Command 'inspect'; if($native.connection -eq 'app' -and $native.bridge.webBuildId -ceq $planValue.webs[1].id) { break }; Start-Sleep -Milliseconds 100 } while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
        if ($native.connection -cne 'app' -or $native.bridge.webBuildId -cne $planValue.webs[1].id) { throw 'BLOCKED_BY_ENVIRONMENT: collection restart application document unavailable; no retry.' }
        $restored=Command 'read' @{selector=$collection.draftSelector}
        $identity=Command 'read' @{selector=$collection.operationSelector}
        if ($restored.value -cne $draft.value -or $identity.value -cne $ctx.operationId) { throw 'Collection draft/ID lost on native restart; retry denied.' }
        $prior=Verify-Lab 'collection' $ctx 'reconcile-collection-before-retry' 'before-retry'
        if ($prior.verified -ne $true) { throw 'Collection independent before-retry reconciliation failed; retry denied.' }
        if ($cut -eq 'after') { $ctx.receiptId=$prior.receiptId }
        # Exactly one explicit retry after an independent read, never an automatic recovery mutation.
        $null=Command 'click' @{selector=$collection.retrySelector}
        $final=Verify-Lab 'collection' $ctx 'reconcile-collection-after-explicit-retry' 'after-retry'
        if ($final.verified -ne $true) { throw 'Collection receipt/allocation reconciliation failed.' }
        $prior.observationId; $final.observationId
      }
      if (@($script:rows | Where-Object {$_.id -eq ('collection-'+$cut+'-recovery') -and $_.status -eq 'passed'}).Count -ne 1) { throw 'Collection recovery failed; further mutations denied.' }
    }
    # Return through the actual existing native menu before the original POS-profile checks.
    $null=Command 'menu' @{action='new-sale'}
  }
  Case 'menu-navigation' {
    foreach($action in @('dashboard','purchases','inventory','maintenance','returns','reports','settings')) {
      $null=Command 'menu' @{action=$action}
      $ctx=Context; $ctx.action=$action
      $proof=Verify-Lab 'attest' $ctx 'observe-native-menu-route-permissions-draft-session'
      if($proof.verified -ne $true) { throw 'Actual menu route/permission/session observation missing.' }
      $proof.observationId
    }
  }
  Case 'backup' {
    $number=Begin-Command 'menu' @{action='backup'}
    Dialog-Button 'save' 'portable-export.json'
    $start=Await-Command $number
    if($start.status -cne 'started' -or -not (Meta $start.requestId)) { throw 'Portable backup did not start.' }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do { $outcome=Command 'outcome' @{requestId=$start.requestId}; if($outcome.status -ne 'pending') { break }; Start-Sleep -Milliseconds 100 } while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    if($outcome.status -cne 'completed' -or $outcome.verified -cne 'file-readback') { throw 'Portable export readback failed.' }
    $export=Read-Json (Join-Path $control 'portable-export.json') 10485760
    if(-not $export.version -or -not $export.data) { throw 'Portable export invalid.' }
    'native-portable-export-readback'
  }
  Case 'restore' {
    $ctx=Context
    $archive=Verify-Lab 'attest' $ctx 'prepare-independent-recovery-archive'
    if($archive.verified -ne $true) { throw 'BLOCKED_BY_ENVIRONMENT: full recovery service/archive unavailable.' }
    $number=Begin-Command 'menu' @{action='restore'}
    Dialog-Button 'open' 'recovery.json'; Dialog-Button 'restore-confirm'
    $start=Await-Command $number
    if($start.status -cne 'started') { throw 'Independent native restore did not start.' }
    $ctx.nativeRequestId=$start.requestId
    $proof=Verify-Lab 'recovery' $ctx 'reconcile-independent-restore-and-attachments'
    $outcome=Command 'outcome' @{requestId=$start.requestId}
    if($proof.verified -ne $true -or $outcome.status -cne 'completed' -or $outcome.verified -cne 'independent-reconciliation') { throw 'Independent recovery/native receipt mismatch.' }
    Row 'attachment-recovery' 'passed' @($proof.observationId)
    $proof.observationId
  }
  Case 'native-print-cancel' {
    $number=Begin-Command 'menu' @{action='print'}; Dialog-Button 'cancel'
    $result=Await-Command $number
    if($result.status -cne 'cancelled' -or $result.success -ne $false) { throw 'Native printer cancellation not observed.' }
    'owned-native-print-cancel'
  }
  Case 'native-print-submit' {
    if($planValue.allowHardwarePrint -ne $true -or -not $planValue.defaultPrinterName) { throw 'BLOCKED_BY_ENVIRONMENT: explicit synthetic paper/output consent not provided.' }
    $printers=Command 'printers'
    $actual=@($printers.printers | Where-Object {$_.name -ceq $planValue.defaultPrinterName -and $_.isDefault -eq $true})
    if($actual.Count -ne 1) { throw 'BLOCKED_BY_ENVIRONMENT: explicitly approved real default printer unavailable.' }
    $number=Begin-Command 'menu' @{action='print'}; Dialog-Button 'print'
    $result=Await-Command $number
    if($result.status -cne 'submitted' -or $result.success -ne $true) { throw 'Native spooler did not accept print request.' }
    'actual-printer-enumeration'; 'owned-native-print-submitted'
  }
  Case 'network-interruption' {
    $ctx=Context
    $draft=Command 'read' @{selector=$planValue.draftSelector}; $operation=Command 'read' @{selector=$planValue.operationSelector}
    if (-not $draft.value -or -not (Meta $operation.value)) { throw 'Persisted network draft/operation required before interruption.' }
    $ctx.operationId=$operation.value
    $baseline=Verify-Lab 'attest' $ctx 'capture-network-restart-baseline'
    if($baseline.verified -ne $true) { throw 'Network/draft baseline unavailable.' }
    $null=Command 'flush'; $null=Command 'network' @{offline=$true}
    Close-Owned
    Launch $candidate $true
    $info=Command 'inspect'
    if($info.bridge.offlinePosting -ne $false) { throw 'Offline financial posting enabled.' }
    $null=Command 'network' @{offline=$false}
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {$info=Command 'inspect'; if($info.connection -eq 'app' -and $info.bridge.webBuildId) {break}; Start-Sleep -Milliseconds 100} while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    if ($info.connection -cne 'app' -or $info.bridge.webBuildId -cne $planValue.webs[1].id -or
        $info.bridge.offlinePosting -ne $false) { throw 'Network recovery application/build unavailable.' }
    $restored=Command 'read' @{selector=$planValue.draftSelector}; $identity=Command 'read' @{selector=$planValue.operationSelector}
    if($draft.value -cne $restored.value -or $operation.value -cne $identity.value) { throw 'Network restart draft/identity lost.' }
    $proof=Verify-Lab 'attest' $ctx 'verify-network-restart-no-financial-replay'
    if($proof.verified -ne $true) { throw 'Independent no-replay network observation missing.' }
    $proof.observationId
  }
  # Source A -> B -> A, same profile; no installer or SQL.
  $upgradeDraft=Command 'read' @{selector=$planValue.draftSelector}
  $upgradeOperation=Command 'read' @{selector=$planValue.operationSelector}
  if(-not $upgradeDraft.value -or -not (Meta $upgradeOperation.value)) { throw 'Synthetic preserved draft/operation required for source switch verification.' }
  $null=Command 'flush'; Close-Owned; Launch $planValue.releases[0]
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {$info=Command 'inspect'; if($info.bridge.webBuildId -ceq $planValue.webs[1].id) {break}; Start-Sleep -Milliseconds 100} while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
  if($info.bridge.shellVersion -cne $planValue.releases[0].version -or $info.bridge.webBuildId -cne $planValue.webs[1].id) { throw 'Previous source baseline incompatible with selected candidate web.' }
  Case 'upgrade-verification' {
    Close-Owned; Launch $candidate
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {$info=Command 'inspect'; if($info.bridge.webBuildId -ceq $planValue.webs[1].id) {break}; Start-Sleep -Milliseconds 100} while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    $draftNow=Command 'read' @{selector=$planValue.draftSelector}; $operationNow=Command 'read' @{selector=$planValue.operationSelector}
    if($info.bridge.shellVersion -cne $candidate.version -or $info.bridge.webBuildId -cne $planValue.webs[1].id -or
       $draftNow.value -cne $upgradeDraft.value -or $operationNow.value -cne $upgradeOperation.value) { throw 'Source upgrade build/profile/draft identity mismatch.' }
    $ctx=Context; $ctx.operationId=$upgradeOperation.value; $ctx.releaseId=$candidate.id; $ctx.entrySha256=$candidate.entrySha256
    $proof=Verify-Lab 'attest' $ctx 'verify-source-upgrade'
    if($proof.verified -ne $true) { throw 'Independent source upgrade/no-financial-replay verification failed.' }
    $proof.observationId; 'scope-approved-source-runtime-switch'
  }
  Case 'rollback-verification' {
    Close-Owned; Launch $planValue.releases[0]
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {$info=Command 'inspect'; if($info.bridge.webBuildId -ceq $planValue.webs[1].id) {break}; Start-Sleep -Milliseconds 100} while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    $draftNow=Command 'read' @{selector=$planValue.draftSelector}; $operationNow=Command 'read' @{selector=$planValue.operationSelector}
    if($info.bridge.shellVersion -cne $planValue.releases[0].version -or $info.bridge.webBuildId -cne $planValue.webs[1].id -or
       $draftNow.value -cne $upgradeDraft.value -or $operationNow.value -cne $upgradeOperation.value) { throw 'Source rollback build/profile/draft identity mismatch.' }
    $ctx=Context; $ctx.operationId=$upgradeOperation.value; $ctx.releaseId=$planValue.releases[0].id; $ctx.entrySha256=$planValue.releases[0].entrySha256
    $proof=Verify-Lab 'attest' $ctx 'verify-source-rollback'
    if($proof.verified -ne $true) { throw 'Independent source rollback/no-database-restore verification failed.' }
    $proof.observationId; 'scope-approved-source-runtime-switch'
  }
  Case 'version-compatibility' {
    Close-Owned
    foreach($release in @($planValue.releases)) {
      foreach($web in @($planValue.webs)) {
        Launch $release
        $ctx=Context; $ctx.webBuildId=$web.id
        $switch=Verify-Lab 'attest' $ctx 'select-web-build'
        if($switch.verified -ne $true) { throw 'Web build switch unverified.' }
        $null=Command 'network' @{offline=$false}
        $clock=[Diagnostics.Stopwatch]::StartNew()
        do {$info=Command 'inspect'; if($info.bridge.webBuildId -ceq $web.id) {break}; Start-Sleep -Milliseconds 100} while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
        if($info.bridge.shellVersion -cne $release.version -or $info.bridge.webBuildId -cne $web.id -or $info.bridge.protocolVersion -ne $web.protocolVersion -or $info.bridge.negotiatedCapabilities.Count -lt 5 -or $info.bridge.offlinePosting -ne $false) { throw 'Actual compatibility pair mismatch.' }
        $script:matrix += [ordered]@{shellId=$release.id;webBuildId=$web.id;observed=$info}
        Close-Owned
        ('compatibility-'+$release.id+'-'+$web.id)
      }
    }
  }
  Launch $candidate
  Case 'tidb-compatibility' {
    $proof=Verify-Lab 'tidb' (Context) 'verify-isolated-tidb-compatibility'
    if($proof.verified -ne $true) { throw 'BLOCKED_BY_ENVIRONMENT: real TiDB required-contract observation unavailable/failed.' }
    $proof.observationId
  }
  Close-Owned
} catch { Write-Output ('Acceptance stopped: '+$_.Exception.Message+'. Any surviving owned process is left for inspection; no cleanup/automatic broad kill.'); }
  $required=@('native-startup','pos-before-interruption','pos-before-recovery','pos-after-interruption','pos-after-recovery','collection-before-interruption','collection-before-recovery','collection-after-interruption','collection-after-recovery','menu-navigation','backup','restore','attachment-recovery','native-print-submit','native-print-cancel','network-interruption','version-compatibility','upgrade-verification','rollback-verification','tidb-compatibility')
foreach($id in $required) { if(@($script:rows | Where-Object {$_.id -ceq $id}).Count -eq 0) { Row $id 'BLOCKED_BY_ENVIRONMENT' } }
$notRun=@('physical-print-output','printer-disconnection','installed-install-upgrade-rollback','approved-signing','keyboard-shortcuts') |
  ForEach-Object { [ordered]@{id=$_;status='NOT_RUN'} }
$report=[ordered]@{format='xm-v5desktop-acceptance-v1';runId=$marker.runId;platform='win32';fixture='actual-application-synthetic-data';cases=$script:rows;compatibilityMatrix=$script:matrix;accepted=$false;upgradeScope='approved-source-runtime-switch';externalAcceptance='BLOCKED_BY_ENVIRONMENT';notRun=$notRun;hardwarePrintingVerified=$false;installedUpgradeVerified=$false;signingVerified=$false;offlinePosting=$false}
Write-New (Join-Path $control 'acceptance.json') $report
Write-Output 'Append-only acceptance report written. submitted means spooler acceptance, not physical output; external findings remain separate.'
if(@($script:rows | Where-Object {$_.status -eq 'failed'}).Count -gt 0) { exit 1 }
exit 2
