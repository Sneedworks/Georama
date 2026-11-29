// Card 1.10 Stage B2 hidden probe (detail v2, D-B2-1 to D-B2-12). It launches the hidden app the way
// tests/e2e/label-feature.mjs does, installs the page module (tests/gpu/export.ts) once, and runs three synthetic
// sizes in order: 257x131 (smoke), 8000x4000, <redacted>. The first FAIL stops the run. It refuses without
// GEORAMA_EXPORT_PROBE=1, and it refuses when the available memory is below GEORAMA_EXPORT_MIN_AVAILABLE_MB
// (default 4096) before anything is launched. No owner map is read. Output is counts and timings only: no pixel
// values, paths or file names.
import { build } from 'esbuild';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, launchApp, rootDir, targetAt } from './harness.mjs';
import { fnv1a32 } from '../../src/core/export/checksum.ts';
import { compareGrade } from '../../src/core/export/compare.ts';
import { assembleSlices } from '../../src/core/export/slices.ts';
import { checkExportSize } from '../../src/core/export/size.ts';
import { planChunks, TRANSFER_MAX_CHUNK_BYTES } from '../../src/core/export/transfer.ts';
import { gradeRgba8 } from '../../src/core/color/grade.ts';
import { GRADE_PARAM_SETS } from '../gpu/grade-vectors.ts';

const SIZES = [
  { width: 257, height: 131 },
  { width: 8000, height: 4000 },
  { width: 7016, height: 4960 },
];
const THRESHOLD = 128;
const PARAMS = GRADE_PARAM_SETS[1];
const OVERALL_MS = 900_000;
const LAYERS = ['mask', 'ground', 'water'];

function fillSeeded(bytes, seed) {
  let s = seed >>> 0 || 1;
  for (let i = 0; i < bytes.length; i++) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    bytes[i] = s & 0xff;
  }
  return bytes;
}

function makeInputs(width, height) {
  const n = width * height * 4;
  return {
    mask: fillSeeded(new Uint8Array(n), 0x1a2b3c01 ^ width),
    ground: fillSeeded(new Uint8Array(n), 0x1a2b3c02 ^ width),
    water: fillSeeded(new Uint8Array(n), 0x1a2b3c03 ^ width),
  };
}

// The firstlight selection (F2 rule at full size) and the grade reference (D-B2-3): sel takes RGB from ground
// when mask alpha >= threshold, else water, with alpha 255; ref is the card 1.2 grade of sel (gradeRgba8).
function referenceOf(inputs, width, height) {
  const { mask, ground, water } = inputs;
  const selection = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 4) {
    const src = mask[i + 3] >= THRESHOLD ? ground : water;
    selection[i] = src[i];
    selection[i + 1] = src[i + 1];
    selection[i + 2] = src[i + 2];
    selection[i + 3] = 255;
  }
  return { selection, reference: gradeRgba8(selection, width, height, PARAMS) };
}

async function memAvailableMb() {
  const text = await readFile('/proc/meminfo', 'utf8');
  const match = /^MemAvailable:\s+(\d+) kB/m.exec(text);
  if (match === null) throw new Error('MemAvailable is not readable');
  return Math.floor(Number(match[1]) / 1024);
}

// Resident memory of the launched process tree, from /proc, in MB (D-B2-9).
async function treeRssMb(rootPid) {
  const parents = new Map();
  const rss = new Map();
  for (const entry of await readdir('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const pid = Number(entry);
      const stat = await readFile(`/proc/${entry}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      parents.set(pid, Number(fields[1]));
      const status = await readFile(`/proc/${entry}/status`, 'utf8');
      const match = /^VmRSS:\s+(\d+) kB/m.exec(status);
      rss.set(pid, match === null ? 0 : Number(match[1]));
    } catch {
      // The process exited between the listing and the read.
    }
  }
  let total = 0;
  const stack = [rootPid];
  const seen = new Set();
  while (stack.length > 0) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += rss.get(pid) ?? 0;
    for (const [child, parent] of parents) if (parent === pid) stack.push(child);
  }
  return Math.round(total / 1024);
}

function startSampler(rootPid) {
  const state = { peakMb: 0, observed: true, stop: false };
  const done = (async () => {
    while (!state.stop) {
      try {
        state.peakMb = Math.max(state.peakMb, await treeRssMb(rootPid));
      } catch {
        state.observed = false;
      }
      await delay(250);
    }
  })();
  return { state, done };
}

async function probeSize(page, sampler, size, maxTextureSize, availableMb) {
  const { width, height } = size;
  const started = performance.now();
  checkExportSize(width, height);
  const n = width * height * 4;
  const inputs = makeInputs(width, height);
  const { selection, reference } = referenceOf(inputs, width, height);
  const ranges = planChunks(n, TRANSFER_MAX_CHUNK_BYTES);
  let inputsMatch = true;
  for (const name of LAYERS) {
    await page.evaluate(`GeoramaExport.beginLayer(${JSON.stringify(name)}, ${n})`, 30_000);
    for (const range of ranges) {
      const text = Buffer.from(inputs[name].subarray(range.start, range.end)).toString('base64');
      await page.evaluate(
        `GeoramaExport.putSlice(${JSON.stringify(name)}, ${range.start}, ${JSON.stringify(text)})`,
        60_000,
      );
    }
    const pageFnv = await page.evaluate(`GeoramaExport.endLayer(${JSON.stringify(name)})`, 120_000);
    if (pageFnv !== fnv1a32(inputs[name])) inputsMatch = false;
  }
  const composed = await page.evaluate(
    `GeoramaExport.compose(${width}, ${height}, ${THRESHOLD}, ${JSON.stringify(PARAMS)})`,
    240_000,
  );
  const texts = [];
  for (const range of ranges) {
    texts.push(await page.evaluate(`GeoramaExport.readSlice(${range.start}, ${range.end})`, 60_000));
  }
  await page.evaluate('GeoramaExport.dispose()', 30_000);
  const out = assembleSlices(n, ranges, texts);
  const outputMatch = fnv1a32(out) === composed.fnv;
  const transferMatch = inputsMatch && outputMatch && composed.bytes === n;
  const total = width * height;
  // v3 pass rule (D-B2-3, D-B2-11): the firstlight readback must hash to sel; the grade stage passes only when
  // the GPU's own maximum difference is at most 1; every output alpha must be 255.
  const firstlightMatch = composed.readbackFnv === fnv1a32(selection);
  const grade = compareGrade(out, reference, width, height);
  const pass = transferMatch && firstlightMatch && grade.maxDiff <= 1 && grade.alphaOk === total;
  const line = [
    `EXPORT size=${width}x${height}`,
    `layers=${LAYERS.length} slices_in=${ranges.length}`,
    `slices_out=${texts.length}`,
    `firstlight=${firstlightMatch ? 'MATCH' : 'MISMATCH'}`,
    `grade_exact=${grade.exact} grade_diff1=${grade.diff1} grade_diff2plus=${grade.diff2plus} grade_max_diff=${grade.maxDiff}`,
    `alpha_ok=${grade.alphaOk}/${total}`,
    `transfer=${transferMatch ? 'MATCH' : 'MISMATCH'}`,
    `max_texture_size=${maxTextureSize}`,
    `available_mb=${availableMb}`,
    `node_rss_mb=${Math.round(process.memoryUsage().rss / 1048576)}`,
    `tree_peak_rss_mb=${sampler.state.observed ? sampler.state.peakMb : 'NOT_OBSERVED'}`,
    `firstlight_ms=${Math.round(composed.firstlightMs)}`,
    `grade_ms=${Math.round(composed.gradeMs)}`,
    `ms=${Math.round(performance.now() - started)}`,
    `result=${pass ? 'PASS' : 'FAIL'}`,
  ].join(' ');
  return { pass, line };
}

async function runProbe() {
  const gateMb = Number(process.env.GEORAMA_EXPORT_MIN_AVAILABLE_MB ?? '4096');
  if (!Number.isSafeInteger(gateMb) || gateMb < 1) {
    console.log('FAIL harness: GEORAMA_EXPORT_MIN_AVAILABLE_MB must be a positive integer');
    return 1;
  }
  const availableMb = await memAvailableMb();
  console.log(`MEMORY available_mb=${availableMb} gate_mb=${gateMb}`);
  if (availableMb < gateMb) {
    console.log('FAIL harness: available memory is below the gate; nothing was launched');
    return 1;
  }
  const root = rootDir();
  const bundle = (
    await build({
      entryPoints: [path.join(root, 'tests/gpu/export.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'GeoramaExport',
      platform: 'browser',
      target: 'es2022',
      write: false,
    })
  ).outputFiles[0].text;

  let app = null;
  let sampler = null;
  try {
    app = await launchApp();
    sampler = startSampler(app.child.pid);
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
    const installed = await page.evaluate(`${bundle};GeoramaExport.probe()`, 60_000);
    console.log(`GPU max_texture_size=${installed.maxTextureSize} renderer=${installed.renderer}`);
    for (const size of SIZES) {
      let result;
      try {
        result = await probeSize(page, sampler, size, installed.maxTextureSize, availableMb);
      } catch (error) {
        const reason = String(error?.message ?? error).split('\n')[0].slice(0, 160);
        result = { pass: false, line: `EXPORT size=${size.width}x${size.height} result=FAIL reason=${reason}` };
      }
      console.log(result.line);
      if (!result.pass) return 1;
    }
    return 0;
  } finally {
    if (sampler) {
      sampler.state.stop = true;
      await sampler.done;
    }
    if (app) await app.shutdown();
  }
}

if (process.env.GEORAMA_EXPORT_PROBE !== '1') {
  console.log('FAIL harness: GEORAMA_EXPORT_PROBE is not set (the owner names this run)');
  process.exitCode = 1;
} else {
  const overall = setTimeout(() => {
    console.log('FAIL harness: overall timeout');
    process.exit(1);
  }, OVERALL_MS);
  overall.unref?.();
  try {
    process.exitCode = await runProbe();
  } catch (error) {
    console.log(`FAIL harness: ${String(error?.message ?? error).split('\n')[0].slice(0, 200)}`);
    process.exitCode = 1;
  }
}
