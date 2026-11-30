// Windows-only OS queries, plus portable identity-selection logic for regression tests.
// Snapshots are observations, not a Job Object or proof against all possible process races.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const key = p => `${p.pid}:${p.created}`;

export function observeOwnedProcesses(rows, root, previous) {
  const owned = new Map(previous.map(p => [key(p), p]));
  if (root) owned.set(key(root), root);
  for (const p of rows) {
    if (p.profile && (!root || p.created >= root.created)) owned.set(key(p), p);
  }
  // Follow only currently live identities. A dead parent's PID may have been reused.
  const live = new Map(rows.map(p => [p.pid, p]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of rows) {
      const parent = live.get(p.parent);
      if (!owned.has(key(p)) && parent && p.created >= parent.created && owned.has(key(parent))) {
        owned.set(key(p), p);
        changed = true;
      }
    }
  }
  return [...owned.values()];
}

export function remainingOwnedProcesses(rows, owned) {
  const ids = new Set(owned.map(key));
  return rows.filter(p => ids.has(key(p)));
}

export async function powershell(script, env) {
  if (process.platform !== 'win32') throw new Error('Windows process observation requires native Windows');
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.win32.isAbsolute(systemRoot)) throw new Error('Missing Windows SystemRoot');
  const exe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await execFileAsync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...env }, windowsHide: true, timeout: 12_000, maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.trim();
}

const SNAPSHOT = String.raw`
$ErrorActionPreference = 'Stop'
$escaped = [regex]::Escape($env:GEORAMA_TEST_PROFILE)
$pattern = '(?i)(?:^|[\s"])--user-data-dir=(?:"' + $escaped + '"|' + $escaped + '(?=[\s"]|$))'
$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,CommandLine | ForEach-Object {
  if ($null -ne $_.CreationDate) {
    @{
      pid = [int64]$_.ProcessId
      parent = [int64]$_.ParentProcessId
      created = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()
      profile = ($null -ne $_.CommandLine -and $_.CommandLine -match $pattern)
      renderer = ($null -ne $_.CommandLine -and $_.CommandLine -match '(?:^|\s)--type=renderer(?:\s|$)')
    }
  }
})
ConvertTo-Json -InputObject $rows -Compress
`;

export async function snapshotWindowsProcesses(profile) {
  const data = JSON.parse(await powershell(SNAPSHOT, { GEORAMA_TEST_PROFILE: profile }));
  if (!Array.isArray(data) || data.length === 0 || data.some(p =>
    !Number.isSafeInteger(p.pid) || !Number.isSafeInteger(p.parent) ||
    !Number.isSafeInteger(p.created) || typeof p.profile !== 'boolean')) {
    throw new Error('Invalid Windows process snapshot');
  }
  return data;
}

// Emergency cleanup only for observed identities, never by executable name.
// Get-Process checks the creation timestamp before termination; final snapshots
// independently confirm disappearance. A PID/start-time race cannot be ruled out.
const STOP = String.raw`
$ErrorActionPreference = 'Stop'
foreach ($row in (ConvertFrom-Json $env:GEORAMA_TEST_OWNED)) {
  $p = Get-Process -Id $row.pid -ErrorAction SilentlyContinue
  if ($null -eq $p) { continue }
  try {
    if ($p.HasExited) { continue }
    if (([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() -ne $row.created) { continue }
    $p.Kill()
  } catch {
    if (-not $p.HasExited) { throw }
  } finally {
    $p.Dispose()
  }
}
`;

export async function stopObservedProcesses(owned) {
  if (owned.length === 0) return;
  await powershell(STOP, { GEORAMA_TEST_OWNED: JSON.stringify(owned.map(({pid, created}) => ({pid, created}))) });
}
