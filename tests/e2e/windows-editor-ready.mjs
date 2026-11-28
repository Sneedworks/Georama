import { setTimeout as delay } from 'node:timers/promises';

const readiness = `(async () => {
  if (location.href !== 'georama://app/index.html' ||
      document.readyState !== 'complete' ||
      document.title !== "Ge'orama" ||
      typeof window.georama?.getAppInfo !== 'function' ||
      !document.querySelector('.app-info')?.textContent.includes('Electron')) return false;
  const info = await window.georama.getAppInfo();
  return info?.platform === 'win32' && info?.e2e === true;
})()`;

export async function waitForEditorReady(page, child, { timeoutMs = 15_000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const assertLive = () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Electron exited before editor readiness (code=${child.exitCode}, signal=${child.signalCode})`);
    }
  };
  do {
    assertLive();
    const ready = await page.evaluate(readiness, Math.max(1, Math.min(1500, deadline - Date.now())));
    assertLive();
    if (ready === true) return;
    if (Date.now() >= deadline) break;
    await delay(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  } while (Date.now() < deadline);
  throw new Error('Windows editor not ready: expected complete app document, welcome UI and trusted preload IPC');
}
