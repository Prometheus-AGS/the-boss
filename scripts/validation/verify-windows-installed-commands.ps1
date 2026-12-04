param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$Installation,
  [Parameter(Mandatory = $true)][string]$PrometheusVersion,
  [string]$PreviousInstaller = '',
  [Parameter(Mandatory = $true)][string]$NodeExecutable,
  [Parameter(Mandatory = $true)][string]$Validator,
  [Parameter(Mandatory = $true)][string]$PlatformKey
)

$ErrorActionPreference = 'Stop'
$profileRoot = New-Item -ItemType Directory -Path (Join-Path (Split-Path $Installation) 'profile')
$env:THE_BOSS_PROFILE_ROOT = $profileRoot.FullName
$commands = Join-Path $profileRoot 'config\commands'
$privateBin = Join-Path $profileRoot 'config\bin'
$receipt = Join-Path $profileRoot 'config\config\path-registration.json'
$publicBinaries = @('prometheus.exe', 'compass.exe', 'rust-mcp-filesystem.exe', 'pk.exe')
$prometheus = Join-Path $commands 'prometheus.exe'
$bundled = Join-Path $Installation "resources\app.asar.unpacked\resources\binaries\$PlatformKey"
$exe = Join-Path $Installation 'The Boss.exe'
$external = New-Item -ItemType Directory -Path (Join-Path (Split-Path $Installation) 'independent')
$pathKey = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$options = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
$original = $pathKey.GetValue('Path', $null, $options)
$kind = if ($null -ne $original) { $pathKey.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$originalToken = $env:GH_TOKEN
$originalGhEnterpriseToken = $env:GH_ENTERPRISE_TOKEN
$env:GH_TOKEN = $null
$env:GH_ENTERPRISE_TOKEN = $null

function Run-Installer($file) {
  $process = Start-Process -FilePath $file -ArgumentList @('/S', '/currentuser', "/D=$Installation") -PassThru -Wait
  if ($process.ExitCode -ne 0) { throw "Installer failed with exit code $($process.ExitCode)" }
}

function Read-EffectivePath {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $local = [Environment]::ExpandEnvironmentVariables($pathKey.GetValue('Path', '', $options))
  "$machine;$local"
}

function Get-InstallerSha256([string]$File) {
  $stream = [IO.File]::OpenRead($File)
  $sha256 = [Security.Cryptography.SHA256]::Create()
  try {
    [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha256.Dispose()
    $stream.Dispose()
  }
}

function Verify-PublicCommands {
  if (!(Test-Path -LiteralPath $receipt -PathType Leaf)) { throw 'The installer did not record ownership of its commands' }
  $registration = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
  if (!$registration.added -or $registration.directory -ne $commands) { throw 'The managed command receipt does not match the installed user PATH entry' }
  $user = $pathKey.GetValue('Path', '', $options) -split ';'
  if ($user[0] -ne $commands) { throw 'Managed command directory does not lead the Windows user PATH' }
  $oldProcessPath = $env:Path
  try {
    $env:Path = Read-EffectivePath
    $cmdFirst = & "$env:SystemRoot\System32\cmd.exe" /d /c 'where.exe prometheus' | Select-Object -First 1
    $psFirst = & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command (
      '(Get-Command prometheus.exe -CommandType Application -All | Select-Object -First 1).Source'
    )
    if ($cmdFirst -ne $prometheus -or $psFirst -ne $prometheus) {
      throw "Unexpected resolution in Command Prompt ($cmdFirst) or PowerShell ($psFirst)"
    }
    if ((& prometheus.exe --version).Trim() -ne "prometheus $PrometheusVersion") {
      throw "Unexpected installed Prometheus version"
    }
    foreach ($binary in $publicBinaries) {
      $digest = Get-InstallerSha256 (Join-Path $commands $binary)
      if ($digest -ne (Get-InstallerSha256 (Join-Path $bundled $binary)) -or $digest -ne $registration.digests.$binary) {
        throw "Installed $binary does not match its packaged executable"
      }
    }
    if (Test-Path (Join-Path $commands 'node.exe')) { throw 'Private Node was exported to the user PATH' }
  } finally {
    $env:Path = $oldProcessPath
  }
}

function Verify-CommandCleanup {
  $entryRemains = $commands -in ($pathKey.GetValue('Path', '', $options) -split ';')
  $remaining = @($publicBinaries | Where-Object { Test-Path -LiteralPath (Join-Path $commands $_) })
  $receiptRemains = Test-Path -LiteralPath $receipt
  if ($entryRemains -or $remaining.Count -or $receiptRemains) {
    throw "Managed command cleanup is incomplete. PATH entry: $entryRemains. Executables: $remaining. Receipt: $receiptRemains."
  }
}

try {
  if ($PreviousInstaller) {
    Run-Installer $PreviousInstaller
    New-Item -ItemType Directory -Path $privateBin, $commands -Force | Out-Null
    Copy-Item (Join-Path $bundled 'prometheus.exe') $privateBin
    Copy-Item (Join-Path $bundled 'prometheus.exe') $external
    # A different executable simulates stale bytes even when the CLI version pin stayed the same.
    Copy-Item (Join-Path $bundled 'pk.exe') $prometheus
    Copy-Item $prometheus (Join-Path $privateBin 'prometheus.exe') -Force
    New-Item -ItemType Directory -Path (Split-Path $receipt) -Force | Out-Null
    [IO.File]::WriteAllText($receipt, (@{ directory = $commands; added = $true; files = @() } | ConvertTo-Json -Compress))
    Copy-Item (Join-Path $bundled 'node.exe') $privateBin
    Copy-Item (Join-Path $bundled 'node.exe') $commands
    $legacyDirectory = New-Item -ItemType Directory -Path (Join-Path $profileRoot 'user-data\commands') -Force
    Copy-Item $prometheus $legacyDirectory.FullName
    $legacyReceipt = Join-Path $profileRoot 'user-data\Data\Prometheus\path-registration.json'
    New-Item -ItemType Directory -Path (Split-Path $legacyReceipt) -Force | Out-Null
    @{ directory = $legacyDirectory.FullName; added = $true; files = @() } | ConvertTo-Json -Compress | Set-Content -LiteralPath $legacyReceipt -Encoding ascii
    $pathKey.SetValue('Path', "$external;$legacyDirectory;$commands;$original", $kind)

    Run-Installer $Installer
    Verify-PublicCommands
    if (Test-Path (Join-Path $legacyDirectory 'prometheus.exe')) { throw 'Legacy managed executable was kept' }
    if ($legacyDirectory.FullName -in ($pathKey.GetValue('Path', '', $options) -split ';')) { throw 'Legacy PATH entry was kept' }
    if (!(Test-Path (Join-Path $external 'prometheus.exe'))) { throw 'Independent executable was removed' }
    Write-Output 'Windows upgrade command precedence, legacy cleanup, and independent executable verified'

    Copy-Item (Join-Path $bundled 'pk.exe') $prometheus -Force
    $registered = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
    $registered.digests.'prometheus.exe' = Get-InstallerSha256 $prometheus
    [IO.File]::WriteAllText($receipt, ($registered | ConvertTo-Json -Compress))
    $lock = [IO.File]::Open($prometheus, 'Open', 'Read', 'Read')
    try {
      $blocked = Start-Process -FilePath $exe -ArgumentList '--install-managed-path' -PassThru -Wait
      if ($blocked.ExitCode -eq 0) { throw 'Replacing an in-use executable reported success' }
    } finally { $lock.Dispose() }
    $repair = Start-Process -FilePath $exe -ArgumentList '--install-managed-path' -PassThru -Wait
    if ($repair.ExitCode -ne 0) { throw 'Command repair failed after the lock was released' }
    Verify-PublicCommands
    Write-Output 'Windows in-use executable recovery verified'

    $machineKey = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey(
      'SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $true
    )
    if (!$machineKey) { throw 'Windows release validation needs an isolated runner with access to the machine PATH' }
    $machinePath = $machineKey.GetValue('Path', '', $options)
    $machineKind = $machineKey.GetValueKind('Path')
    try {
      $machineKey.SetValue('Path', "$machinePath;$external", $machineKind)
      $check = Start-Process -FilePath $exe -ArgumentList '--install-managed-path' -PassThru -Wait
      if ($check.ExitCode -ne 0) { throw 'Installer actor failed to report the machine PATH conflict' }
      $conflict = Join-Path $external 'prometheus.exe'
      $reported = (Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json).conflicts
      if ($conflict -notin $reported -or !(Test-Path -LiteralPath $conflict)) {
        throw 'Machine PATH conflict was not reported or its independent executable was removed'
      }
      Write-Output 'Windows machine PATH conflict reported and independent executable preserved'
    } finally {
      $machineKey.SetValue('Path', $machinePath, $machineKind)
      $machineKey.Dispose()
    }
  } else {
    Run-Installer $Installer
    Verify-PublicCommands
  }

  & $NodeExecutable $Validator $PlatformKey (Join-Path $Installation 'resources')
  if ($LASTEXITCODE -ne 0) { throw 'Installed application payload validation failed' }
  $uninstaller = Get-ChildItem -LiteralPath $Installation -Filter 'Uninstall*.exe' | Select-Object -First 1
  if (!$uninstaller) { throw 'No installed uninstaller found' }
  $appExe = Join-Path $Installation 'The Boss.exe'
  $directCleanup = Start-Process -FilePath $appExe -ArgumentList '--remove-managed-path' -PassThru -Wait
  if ($directCleanup.ExitCode -ne 0) { throw "Managed cleanup command exited with code $($directCleanup.ExitCode)" }
  Verify-CommandCleanup
  Write-Output 'Direct managed command cleanup verified'
  $restore = Start-Process -FilePath $appExe -ArgumentList '--install-managed-path' -PassThru -Wait
  if ($restore.ExitCode -ne 0) { throw 'Could not restore command registration for the NSIS uninstall check' }
  Verify-PublicCommands

  $temporaryUninstaller = Join-Path (Split-Path $Installation) 'Smoke-Uninstall.exe'
  Copy-Item -LiteralPath $uninstaller.FullName -Destination $temporaryUninstaller
  # NSIS otherwise starts a detached temporary copy and reports the launcher's exit code.
  $cleanup = Start-Process -FilePath $temporaryUninstaller -ArgumentList @('/S', '/currentuser', "_?=$Installation") -PassThru -Wait
  if ($cleanup.ExitCode -ne 0) { throw "Uninstall exited with code $($cleanup.ExitCode)" }
  if (Test-Path -LiteralPath $appExe) { throw 'Uninstall left behind the application executable' }
  Verify-CommandCleanup
  if ($PreviousInstaller -and !(Test-Path -LiteralPath (Join-Path $external 'prometheus.exe'))) {
    throw 'Uninstall removed the independent Prometheus executable'
  }
  Write-Output 'Windows installed command precedence, payloads, and uninstall verified'
} finally {
  if ($null -eq $original) { $pathKey.DeleteValue('Path', $false) }
  else { $pathKey.SetValue('Path', $original, $kind) }
  $pathKey.Dispose()
  $env:GH_TOKEN = $originalToken
  $env:GH_ENTERPRISE_TOKEN = $originalGhEnterpriseToken
}
