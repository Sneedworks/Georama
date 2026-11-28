// Native Windows test-only launch. Own the actual Electron process, not an
// intermediate Node launcher, so taskkill /T can target its process tree.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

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

export async function launchWindowsApp(root, freePort) {
  if (process.platform !== 'win32') throw new Error('Windows GPU harness requires native Windows');
  const binary = createRequire(import.meta.url)('electron');
  const rendererPort = await freePort();
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'georama-gpu-win-'));
  const connections = [];
  let child;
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
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
      shell: false,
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
      try {
        // Ask the actual browser to close before closing the debugger sockets.
        // On startup failure there may be no connection: go straight to taskkill.
        const connection = connections[0];
        if (connection && !hasExited(child)) {
          try { await connection.send('Browser.close', {}, 1000); } catch { /* target can close first */ }
        }
        for (const page of connections) {
          try { page.close(); } catch { /* already disconnected */ }
        }
        if (connection) await waitForExit(child, 1500);
        if (!hasExited(child)) {
          const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore', windowsHide: true, timeout: 3000,
          });
          const exited = await waitForExit(child, 1500);
          if (!exited) {
            throw new Error(`Windows Electron did not exit (taskkill status=${result.status}, error=${result.error?.code ?? 'none'})`);
          }
        }
      } finally {
        await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    })();
    return shutdownPromise;
  };
  return { child, temporaryDirectory, connections, rendererPort, shutdown };
}
