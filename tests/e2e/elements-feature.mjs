// Card 1.9 hidden element run (detail v2 section 12.5). Launches the hidden app the way tests/e2e/gl.mjs does, sets the font
// named by LABEL_FONT_SANS into the page before the bundle runs (harness only; the same rule as the card 1.8f label run),
// runs the elements cases, and exits non-zero on any failure or when no case ran. The font path, size and bytes are never printed.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, launchApp, rootDir, targetAt } from './harness.mjs';

const CASE_FILTER = 'elements: ';
const OVERALL_MS = 240_000;

async function main() {
  const fontPath = process.env.LABEL_FONT_SANS ?? '';
  if (fontPath === '') {
    console.log('FAIL harness: LABEL_FONT_SANS is not set (the owner names the font file for each run)');
    return 1;
  }
  const root = rootDir();
  const bundle = (
    await build({
      entryPoints: [path.join(root, 'tests/gpu/index.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'GeoramaGpuTests',
      platform: 'browser',
      target: 'es2022',
      write: false,
    })
  ).outputFiles[0].text;
  const fontBase64 = (await readFile(fontPath)).toString('base64');

  let app = null;
  try {
    app = await launchApp();
    const pageTarget = await targetAt(
      app.rendererPort,
      (target) => target.type === 'page' && target.url.startsWith('georama://app/'),
      app.child,
    );
    const page = await connect(pageTarget.webSocketDebuggerUrl, app.connections);
    await page.send('Runtime.enable');
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && !(await page.evaluate(`document.readyState === 'complete'`))) {
      await delay(100);
    }
    const report = await page.evaluate(
      `globalThis.__GEORAMA_LABEL_FONT_BASE64__ = ${JSON.stringify(fontBase64)};${bundle};GeoramaGpuTests.runAll(${JSON.stringify(CASE_FILTER)})`,
      120_000,
    );
    console.log(`RENDERER ${report.renderer}`);
    let passed = 0;
    let failed = 0;
    for (const result of report.results) {
      if (result.ok) {
        passed++;
        console.log(`PASS ${result.name} (${result.ms} ms): ${result.detail}`);
      } else {
        failed++;
        console.log(`FAIL ${result.name}: ${result.detail}`);
      }
    }
    if (report.results.length === 0) {
      console.log('FAIL harness: the elements cases did not run');
      return 1;
    }
    console.log(`SUMMARY passed=${passed} failed=${failed}`);
    return failed === 0 ? 0 : 1;
  } finally {
    if (app) await app.shutdown();
  }
}

const overall = setTimeout(() => {
  console.log('FAIL harness: overall timeout');
  process.exit(1);
}, OVERALL_MS);
overall.unref?.();

try {
  process.exitCode = await main();
} catch (error) {
  console.log(`FAIL harness: ${error.stack ?? error.message}`);
  process.exitCode = 1;
}
