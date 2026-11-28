// Native smoke of the GPU-capable harness; not a GPU capability or driver test.
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { connect, launchApp, targetAt } from './harness.mjs';

if (process.platform !== 'win32') throw new Error('Windows only');

async function check(useConnection) {
  const app = await launchApp();
  try {
    assert.ok(app.child.pid);
    assert.ok(!app.child.spawnargs.includes('--disable-gpu'));
    if (useConnection) {
      const target = await targetAt(app.rendererPort,
        entry => entry.type === 'page' && entry.url.startsWith('georama://app/'), app.child);
      const page = await connect(target.webSocketDebuggerUrl, app.connections);
      assert.deepEqual(await page.evaluate('Object.keys(window.georama)'), ['getAppInfo']);
      const info = await page.evaluate('window.georama.getAppInfo()');
      assert.equal(info.platform, 'win32');
      assert.equal(info.e2e, true);
    }
  } finally {
    const shutdown = app.shutdown();
    assert.equal(app.shutdown(), shutdown);
    await shutdown;
  }
  assert.ok(app.child.exitCode !== null || app.child.signalCode !== null, 'Electron root must exit');
  await assert.rejects(stat(app.temporaryDirectory), { code: 'ENOENT' });
}

await check(true);
console.log('PASS GPU-capable Windows launch, minimal preload, graceful shutdown and profile cleanup');
await check(false);
console.log('PASS Windows shutdown without debugger connection and profile cleanup');
