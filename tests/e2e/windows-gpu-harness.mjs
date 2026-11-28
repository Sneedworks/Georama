// Native Windows test-only launch. Own the actual Electron process, not an
// intermediate Node launcher, so taskkill /T can target its process tree.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { observeOwnedProcesses, remainingOwnedProcesses, snapshotWindowsProcesses, stopObservedProcesses } from './windows-process-tree.mjs';
import { waitForEditorReady } from './windows-editor-ready.mjs';

function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child, timeoutMs) {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = result => {
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(result);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(hasExited(child)), timeoutMs);
    child.once('exit', onExit);
    if (hasExited(child)) finish(true);
  });
}

const execFileAsync = promisify(execFile);

// Browser.close belongs to the browser target, not a renderer/page target.
// Keep this best-effort request bounded, including socket establishment.
async function closeBrowser(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) throw new Error(`Browser debugger HTTP ${response.status}`);
  const { webSocketDebuggerUrl } = await response.json();
  const url = new URL(webSocketDebuggerUrl);
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' ||
      url.port !== String(port) || !url.pathname.startsWith('/devtools/browser/')) {
    throw new Error('Unexpected browser debugger URL');
  }
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      const finish = (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Browser.close timed out')), 2500);
      socket.addEventListener('open', () => {
        try { socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })); }
        catch (error) { finish(error); }
      }, { once: true });
      socket.addEventListener('message', ({ data }) => {
        try {
          const reply = JSON.parse(String(data));
          if (reply.id === 1) finish(reply.error ? new Error(JSON.stringify(reply.error)) : undefined);
        } catch (error) { finish(error); }
      });
      socket.addEventListener('close', () => finish(), { once: true });
      socket.addEventListener('error', () => finish(new Error('Browser debugger connection failed')), { once: true });
    });
  } finally {
    socket.close();
  }
}

export async function launchWindowsApp(root, freePort) {
  if (process.platform !== 'win32') throw new Error('Windows GPU harness requires native Windows');
  const binary = createRequire(import.meta.url)('electron');
  const rendererPort = await freePort();
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'georama-gpu-win-'));
  const connections = [];
  let child;
  let rootIdentity;
  let owned = [];
  let stderr = '';
  const observeTree = async () => {
    const rows = await snapshotWindowsProcesses(temporaryDirectory);
    if (!rootIdentity && !hasExited(child)) rootIdentity = rows.find(p => p.pid === child.pid && p.profile);
    owned = observeOwnedProcesses(rows, rootIdentity, owned);
    return remainingOwnedProcesses(rows, owned);
  };
  try {
    child = spawn(binary, [
      '.',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${rendererPort}`,
      `--remote-allow-origins=http://127.0.0.1:${rendererPort}`,
      `--user-data-dir=${temporaryDirectory}`,
    ], {
      cwd: root,
      env: { ...process.env, GEORAMA_E2E: '1', GEORAMA_DEVTOOLS: '0' },
      stdio: ['ignore', 'inherit', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    child.stderr.on('data', chunk => {
      stderr = (stderr + String(chunk)).slice(-4096);
      process.stderr.write(chunk);
    });
    // No --disable-gpu, software-renderer override or sandbox override.
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }

  let shutdownPromise;
  const shutdown = () => {
    shutdownPromise ??= (async () => {
      const errors = [];
      try {
        try { await observeTree(); } catch (error) { errors.push(error); }
        const connected = connections.length > 0;
        if (connected && !hasExited(child)) {
          try { await closeBrowser(rendererPort); }
          catch (error) { console.warn(`CLEANUP browser close: ${error.message}`); }
        }
        for (const page of connections) {
          try { page.close(); } catch { /* already disconnected */ }
        }
        // GPU contexts and the GPU subprocess can take longer to release than
        // a welcome-screen-only smoke. Keep waiting for the actual child exit.
        if (connected) await waitForExit(child, 5000);
        if (!hasExited(child)) {
          let diagnostic = 'taskkill completed';
          try {
            // Do not block the Node event loop while waiting on Windows.
            const result = await execFileAsync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
              windowsHide: true, timeout: 3000, maxBuffer: 16384,
            });
            diagnostic = String(result.stdout || result.stderr).trim() || diagnostic;
          } catch (error) {
            diagnostic = [error.code, error.stderr, error.stdout, error.message].filter(Boolean).join(' ').trim();
          }
          if (!await waitForExit(child, 1500)) {
            // Diagnostic only. Do not treat a missing PID or a taskkill return
            // code as proof that the owned child has exited.
            let pidState = 'present';
            try { process.kill(child.pid, 0); }
            catch (error) { pidState = error.code ?? error.message; }
            throw new Error(`Windows Electron exit not observed (pid=${child.pid}, probe=${pidState}): ${diagnostic}`);
          }
        }
        console.log(`CLEANUP Windows Electron exited (code=${child.exitCode}, signal=${child.signalCode})`);
      } catch (error) {
        errors.push(error);
      }
      try {
        let remaining = await observeTree();
        if (remaining.length) {
          // Give GPU/utility children a chance to finish, even after the browser exits.
          await delay(400);
          remaining = await observeTree();
        }
        if (remaining.length) {
          console.warn(`CLEANUP observed ${remaining.length} surviving Windows process(es); emergency termination`);
          await stopObservedProcesses(remaining);
          await delay(400);
          remaining = await observeTree();
        }
        if (remaining.length) throw new Error(`Windows process observation still sees ${remaining.length} owned process(es)`);
        // A second independent observation after the first empty result.
        await delay(200);
        if ((await observeTree()).length) throw new Error('Windows owned process reappeared during cleanup');
        console.log(`CLEANUP Windows observed process identities gone (tracked=${owned.length})`);
      } catch (error) { errors.push(error); }
      try {
        await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (error) { errors.push(error); }
      if (errors.length) throw new AggregateError(errors, `Windows cleanup failed: ${errors.map(e => e.message).join('; ')}`);
    })();
    return shutdownPromise;
  };
  try {
    await observeTree();
    if (!rootIdentity) throw new Error(`Windows Electron root identity was not observed (code=${child.exitCode}, signal=${child.signalCode}); Electron stderr tail: ${stderr}`);
  } catch (error) {
    try { await shutdown(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], `${error.message}; ${cleanupError.message}`); }
    throw error;
  }
  const waitForReady = async page => {
    const start = performance.now();
    try {
      await waitForEditorReady(page, child);
      console.log(`READY Windows editor and preload (${Math.round(performance.now() - start)} ms)`);
    }
    catch (error) { throw new Error(`${error.message}; Electron stderr tail: ${stderr}`); }
  };
  return { child, temporaryDirectory, connections, rendererPort, shutdown, waitForReady, observeTree };
}
