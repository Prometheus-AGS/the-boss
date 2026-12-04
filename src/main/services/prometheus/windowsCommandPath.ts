import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import { BOSS_PUBLIC_BINARIES, getBossBinaryFilename } from '@main/utils/bossCommandBinaries'

const execFileAsync = promisify(execFile)

type WindowsPathState = { added: boolean; first: boolean; conflicts: string[] }

const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$directory = $env:BOSS_COMMAND_DIRECTORY
$legacy = $env:BOSS_LEGACY_COMMAND_DIRECTORY
$action = $env:BOSS_COMMAND_PATH_ACTION
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
function Normalize-Entry($entry) {
  $expanded = [Environment]::ExpandEnvironmentVariables(([string]$entry).Trim().Trim('"')).Replace('/', '\')
  if ($expanded -match '^[A-Za-z]:\\$') { return $expanded }
  $expanded.TrimEnd('\')
}
try {
  $value = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $entries = @(if ($value -ne '') { $value -split ';' })
  $keyName = @($key.GetValueNames() | Where-Object { $_ -ieq 'Path' }) | Select-Object -First 1
  $kind = if ($keyName) { $key.GetValueKind($keyName) } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
  $owned = Normalize-Entry $directory
  $added = -not ($entries | Where-Object { (Normalize-Entry $_) -ieq $owned })
  if ($action -ne 'inspect') {
    $previous = Normalize-Entry $legacy
    $entries = @($entries | Where-Object {
      $entry = Normalize-Entry $_
      $entry -ine $owned -and ($previous -eq '' -or $entry -ine $previous)
    })
    if ($action -eq 'install') { $entries = @($directory) + $entries }
    $next = $entries -join ';'
    if ($next -cne $value) {
      $key.SetValue('Path', $next, $kind)
      Add-Type -Namespace Boss -Name Environment -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);'
      $result = [UIntPtr]::Zero
      [void][Boss.Environment]::SendMessageTimeout([IntPtr]0xffff, 0x001a, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
    }
  }
} finally { $key.Dispose() }
$conflicts = @()
if ($action -ne 'remove') {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  foreach ($entry in ($machine -split ';')) {
    $prefix = Normalize-Entry $entry
    if (-not [IO.Path]::IsPathRooted($prefix)) { continue }
    foreach ($name in ($env:BOSS_COMMAND_FILENAMES -split ';')) {
      $candidate = [IO.Path]::Combine($prefix, $name)
      if ($prefix -ine $owned -and (Test-Path -LiteralPath $candidate -PathType Leaf -ErrorAction SilentlyContinue)) {
        $conflicts += $candidate
      }
    }
  }
}
$first = @($entries).Count -gt 0 -and (Normalize-Entry $entries[0]) -ieq $owned
@{added = $added; first = $first; conflicts = @($conflicts | Select-Object -Unique)} | ConvertTo-Json -Compress
`

export async function updateWindowsCommandPath(
  directory: string,
  action: 'inspect' | 'install' | 'remove',
  legacyDirectory = ''
): Promise<WindowsPathState> {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // Windows PowerShell can emit CLIXML diagnostics on stderr even on success.
  const { stdout } = await execFileAsync(
    powershell,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    {
      windowsHide: true,
      env: {
        ...process.env,
        BOSS_COMMAND_DIRECTORY: directory,
        BOSS_LEGACY_COMMAND_DIRECTORY: legacyDirectory,
        BOSS_COMMAND_PATH_ACTION: action,
        BOSS_COMMAND_FILENAMES: BOSS_PUBLIC_BINARIES.map(getBossBinaryFilename).join(';')
      }
    }
  )
  return JSON.parse(stdout) as WindowsPathState
}
