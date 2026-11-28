// Native smoke of the GPU-capable harness; not a GPU capability or driver test.
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, launchApp, targetAt } from './harness.mjs';

if (process.platform !== 'win32') throw new Error('Windows only');

async function check(useConnection, abrupt = false) {
  const app = await launchApp();
  try {
    assert.ok(app.child.pid);
    assert.ok(!app.child.spawnargs.includes('--disable-gpu'));
    if (useConnection) {
      const target = await targetAt(app.rendererPort,
        entry => entry.type === 'page' && entry.url.startsWith('georama://app/'), app.child);
      const page = await connect(target.webSocketDebuggerUrl, app.connections);
      await app.waitForReady(page);
      assert.deepEqual(await page.evaluate('Object.keys(window.georama)'), ['getAppInfo']);
      const info = await page.evaluate('window.georama.getAppInfo()');
      assert.equal(info.platform, 'win32');
      assert.equal(info.e2e, true);
      assert.equal(await page.evaluate('Object.isFrozen(window.georama)'), true);
      assert.equal(await page.evaluate('typeof require'), 'undefined');
      assert.equal(await page.evaluate('typeof process'), 'undefined');
      const live = await app.observeTree();
      assert.ok(live.some(p => p.pid === app.child.pid), 'positive control: OS snapshot sees Electron root');
      assert.ok(live.some(p => p.pid !== app.child.pid), 'positive control: OS snapshot sees Electron descendants');
      if (abrupt) {
        assert.equal(app.child.kill(), true, 'force termination of the owned Electron root');
        const deadline = Date.now() + 5000;
        while (app.child.exitCode === null && app.child.signalCode === null && Date.now() < deadline) await delay(50);
        assert.ok(app.child.exitCode !== null || app.child.signalCode !== null, 'positive control: root exited before cleanup');
      }
    }
  } finally {
    const shutdown = app.shutdown();
    assert.equal(app.shutdown(), shutdown);
    await shutdown;
  }
  assert.ok(app.child.exitCode !== null || app.child.signalCode !== null, 'Electron root must exit');
  assert.deepEqual(await app.observeTree(), [], 'no observed owned Windows process remains');
  await assert.rejects(stat(app.temporaryDirectory), { code: 'ENOENT' });
}

for (let i = 1; i <= 3; i++) {
  await check(true);
  console.log(`PASS GPU-capable Windows launch ${i}/3, minimal preload and observed process/profile cleanup`);
}
await check(false);
console.log('PASS Windows shutdown without debugger connection, observed process and profile cleanup');

await check(true, true);
console.log('PASS Windows cleanup after abrupt Electron root exit');
