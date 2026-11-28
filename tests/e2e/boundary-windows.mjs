// Test-only Windows adapter for the existing loopback boundary suite.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { observeOwnedProcesses, remainingOwnedProcesses, snapshotWindowsProcesses, stopObservedProcesses, powershell } from './windows-process-tree.mjs';

const run = promisify(execFile);
const state = new WeakMap();
const exited = child => child.exitCode !== null || child.signalCode !== null;

export function selectOwnedListeners(rows, owned) {
  const ids = new Set(owned.map(p => p.pid));
  return rows.filter(row => ids.has(row.pid));
}

export function assertInspectorListeners(rows, ports) {
  assert.equal(rows.length, ports.length, 'unexpected number of owned listeners');
  for (const row of rows) {
    assert.equal(row.protocol, 'TCP');
    assert.equal(row.address, '127.0.0.1', 'non-loopback inspector listener');
  }
  assert.deepEqual(rows.map(row => row.port).sort((a,b) => a-b), [...ports].sort((a,b) => a-b));
}

const LISTENERS = String.raw`
$ErrorActionPreference = 'Stop'
$rows = @(
  Get-NetTCPConnection -State Listen | ForEach-Object {
    @{pid=[int64]$_.OwningProcess;address=[string]$_.LocalAddress;port=[int]$_.LocalPort;protocol='TCP'}
  }
  Get-NetUDPEndpoint | ForEach-Object {
    @{pid=[int64]$_.OwningProcess;address=[string]$_.LocalAddress;port=[int]$_.LocalPort;protocol='UDP'}
  }
)
ConvertTo-Json -InputObject $rows -Compress
`;

async function observe(child) {
  const info = state.get(child);
  const rows = await snapshotWindowsProcesses(info.profile);
  if (!info.root && !exited(child)) info.root = rows.find(p => p.pid === child.pid && p.profile);
  info.owned = observeOwnedProcesses(rows, info.root, info.owned);
  return remainingOwnedProcesses(rows, info.owned);
}

export async function windowsBoundaryLaunch(root, appRoot, extra, profile, env, children) {
  // Exercise the real launcher, not a direct Electron bypass.
  const child = spawn(process.execPath, [path.join(root,'scripts/run-electron.mjs'),'.',`--user-data-dir=${profile}`,...extra], {
    cwd: appRoot, env, windowsHide: true, shell: false, stdio: ['ignore','pipe','pipe'],
  });
  child.logs = [];
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => child.logs.push(String(chunk)));
  state.set(child, {profile, root: undefined, owned: [], stop: undefined});
  children.add(child);
  await new Promise((resolve,reject) => { child.once('spawn',resolve); child.once('error',reject); });
  await observe(child);
  if (!state.get(child).root) throw new Error('Windows boundary launcher identity not observed: '+child.logs.join(''));
  return child;
}

export async function windowsBoundarySockets(child, waitForRenderer = false) {
  let owned;
  const deadline = performance.now() + 30_000;
  do {
    if (exited(child)) throw new Error('Windows boundary launcher exited: '+child.logs.join(''));
    owned = await observe(child);
    if (!waitForRenderer || owned.some(p => p.renderer)) break;
    await delay(100);
  } while (performance.now() < deadline);
  assert.ok(owned.some(p => p.pid === child.pid), 'launcher positive control');
  assert.ok(owned.some(p => p.renderer), 'renderer positive control');
  const rows = JSON.parse(await powershell(LISTENERS, {}));
  assert.ok(Array.isArray(rows) && rows.length > 0, 'OS listener snapshot positive control');
  for (const row of rows) {
    assert.ok(Number.isSafeInteger(row.pid) && Number.isSafeInteger(row.port) &&
      typeof row.address === 'string' && ['TCP','UDP'].includes(row.protocol), 'invalid OS listener record');
  }
  return { owned, sockets: selectOwnedListeners(rows, owned) };
}

async function waitExit(child, ms) {
  const deadline = performance.now() + ms;
  while (!exited(child) && performance.now() < deadline) await delay(50);
  return exited(child);
}

export function windowsBoundaryStop(child, children, graceful = false) {
  if (!child?.pid) { children.delete(child); return Promise.resolve(); }
  const info = state.get(child);
  info.stop ??= (async () => {
    const errors = [];
    try { await observe(child); } catch (e) { errors.push(e); }
    // For debug runs, the caller schedules app.quit() on the main inspector
    // before detaching both inspectors. No forced termination counts as clean.
    if (graceful && !await waitExit(child, 8000)) errors.push(new Error('Windows boundary graceful exit not observed'));
    if (!exited(child)) {
      try {
        await run(path.join(process.env.SystemRoot,'System32','taskkill.exe'), ['/PID',String(child.pid),'/T','/F'], {windowsHide:true,timeout:5000,maxBuffer:16384});
      } catch (e) { if (!exited(child)) errors.push(e); }
      if (!await waitExit(child, 3000)) errors.push(new Error('Windows boundary launcher exit not observed'));
    }
    try {
      let remaining = await observe(child);
      if (remaining.length) {
        await delay(400);
        remaining = await observe(child);
      }
      if (remaining.length) {
        await stopObservedProcesses(remaining);
        await delay(400);
      }
      assert.deepEqual(await observe(child), [], 'observed Windows descendants remain');
      await delay(200);
      assert.deepEqual(await observe(child), [], 'owned process reappeared');
      console.log(`CLEANUP Windows boundary observed process identities gone (tracked=${info.owned.length})`);
    } catch (e) { errors.push(e); }
    if (errors.length) throw new AggregateError(errors, errors.map(e => e.message).join('; '));
    children.delete(child);
  })();
  return info.stop;
}
