import { setTimeout as delay } from 'node:timers/promises';

const documentReady = `location.href === 'georama://app/index.html' &&
  document.readyState === 'complete' &&
  document.title === "Ge'orama" &&
  typeof window.georama?.getAppInfo === 'function' &&
  !!document.querySelector('.app-info')?.textContent.includes('Electron')`;

// The document probe above is synchronous and side-effect-free. Only after it
// succeeds do we issue one IPC call. Never repeat a timed-out IPC request.
const preloadReady = `(async () => {
  const info = await window.georama.getAppInfo();
  return info?.platform === 'win32' && info?.e2e === true;
})()`;

export async function waitForEditorReady(page, child, { timeoutMs = 30_000, intervalMs = 100 } = {}) {
  const deadline = performance.now() + timeoutMs;
  const assertLive = () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Electron exited before editor readiness (code=${child.exitCode}, signal=${child.signalCode})`);
    }
  };
  const remaining = () => Math.max(0, Math.floor(deadline - performance.now()));
  let last = 'document not ready';
  do {
    assertLive();
    let ready;
    try {
      ready = await page.evaluate(documentReady, Math.max(1, Math.min(5000, remaining())));
      last = 'document not ready';
    } catch (error) {
      // Only the synchronous observation may be repeated after a transient
      // navigation or a response timeout. A closed debugger or other error
      // still fails immediately. All probes share one absolute deadline.
      if (!/Execution context was destroyed|Cannot find context with specified id|^Runtime\.evaluate timed out$/i.test(error.message)) throw error;
      last = error.message;
    }
    assertLive();
    if (ready === true) {
      if (!remaining()) break;
      let ipc;
      try {
        ipc = await page.evaluate(preloadReady, Math.max(1, Math.min(10_000, remaining())));
      } catch (error) {
        assertLive();
        throw new Error(`Windows preload IPC readiness failed: ${error.message}`, { cause: error });
      }
      assertLive();
      if (ipc !== true) throw new Error('Windows preload IPC returned unexpected application information');
      if (!remaining()) throw new Error('Windows editor readiness deadline expired during preload IPC');
      return;
    }
    if (!remaining()) break;
    await delay(Math.min(intervalMs, remaining()));
  } while (remaining());
  throw new Error(`Windows editor not ready within ${timeoutMs} ms: ${last}`);
}
