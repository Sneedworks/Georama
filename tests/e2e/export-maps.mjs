// Card 1.10 Stage C step 2b (detail v4.2, C8 to C15): the hidden full-map export harness.
// It mirrors tests/e2e/export-probe.mjs: the same hidden launch (harness.mjs), the same page bundle, the same memory
// gate and tree sampler, and the same pass rule (P1). It refuses without GEORAMA_EXPORT_MAPS=1, before anything is
// read or launched. Two invocations make up one window (detail, Window section):
//   GEORAMA_EXPORT_PHASE=look  runs a synthetic asymmetric texture through the same path (no map read).
//   GEORAMA_EXPORT_PHASE=maps  runs the maps in GEORAMA_EXPORT_MAP_LIST, in order, inside one app.
// Inputs: GEORAMA_EXPORT_OUT_DIR (outside the repository root); GEORAMA_EXPORT_MIN_AVAILABLE_MB (default 4096; the
// value named in the window yes). Output is counts and timings only: no paths, file names, labels or pixel values.
// Errors print the stage and the error code or name only (C13). A FAIL stops the phase; no retries.
import { build } from 'esbuild';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, launchApp, rootDir, targetAt } from './harness.mjs';
import { fnv1a32 } from '../../src/core/export/checksum.ts';
import { compareGrade } from '../../src/core/export/compare.ts';
import { checkFullMapRasters, fullMapExtent } from '../../src/core/export/fullmap.ts';
import { encodePngRgba8 } from '../../src/core/export/png.ts';
import { flipRows } from '../../src/core/export/rows.ts';
import { checkMemoryGate } from '../../src/core/export/memgate.ts';
import { settleMemory } from '../../src/core/export/settle.ts';
import { assembleSlices } from '../../src/core/export/slices.ts';
import { checkExportSize } from '../../src/core/export/size.ts';
import { planChunks, TRANSFER_MAX_CHUNK_BYTES } from '../../src/core/export/transfer.ts';
import { gradeRgba8 } from '../../src/core/color/grade.ts';
import { buildFirstLightLayers } from '../../src/core/firstlight/layers.ts';
import { readWdMap, validateWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { R1_BASE, themeToGradeParams, themeToGradeParamsClamped } from '../../src/core/theme/mapping.ts';
import { thresholdFromWaterLevel } from '../../src/renderer/render/compose/classify.ts';

const LAYERS = ['mask', 'ground', 'water'];
const OVERALL_MS = 2_400_000; // C12: 40 minutes, the standing window length.
const LOOK_SIZE = { width: 257, height: 131 };
const LOOK_THRESHOLD = 128;

function refuse(message) {
  console.log(`FAIL harness: ${message}`);
  return 1;
}

async function memAvailableMb() {
  const text = await readFile('/proc/meminfo', 'utf8');
  const match = /^MemAvailable:\s+(\d+) kB/m.exec(text);
  if (match === null) throw new Error('MemAvailable is not readable');
  return Math.floor(Number(match[1]) / 1024);
}

// Resident memory of the launched process tree, from /proc, in MB (as the probe, D-B2-9).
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

// The synthetic look (C11): land on the left 60 percent of the columns, water on the right; ground red ramps with x,
// green with y; a 16 x 16 block in data rows H-16 to H-1 (the last 16 rows), columns 0 to 15 (inside the land), marks the
// orientation (detail v5, C16): the single flip writes it to the top-left of the PNG; water is blue-grey.
function lookInputs(width, height) {
  const n = width * height * 4;
  const mask = new Uint8Array(n);
  const ground = new Uint8Array(n);
  const water = new Uint8Array(n);
  const landEdge = Math.floor(width * 0.6);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const marker = x < 16 && y >= height - 16;
      mask[i + 3] = x < landEdge ? 255 : 0;
      ground[i] = marker ? 255 : Math.floor((x * 255) / (width - 1));
      ground[i + 1] = Math.floor((y * 255) / (height - 1));
      ground[i + 2] = 96;
      ground[i + 3] = 255;
      water[i] = 24;
      water[i + 1] = 64;
      water[i + 2] = 160;
      water[i + 3] = 255;
    }
  }
  return { mask, ground, water };
}

// A map whose theme lost a field still has to export. The fallback lives here, in the harness, so the
// mapping keeps its strict no-default rule and the core file stays identical to master's.
function themeInputFor(theme) {
  const pick = (key) => {
    const value = theme?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : R1_BASE[key];
  };
  return {
    waterHue: pick('waterHue'),
    waterSaturation: pick('waterSaturation'),
    waterValue: pick('waterValue'),
    vignetteStrength: pick('vignetteStrength'),
  };
}

// The firstlight selection (F2 rule: mask alpha at or above the threshold takes ground, else water, alpha 255) and
// the grade reference of that selection with the map's grade parameters (the probe's reference, with the parameters
// passed in).
function referenceOf(inputs, width, height, threshold, gradeParams) {
  const { mask, ground, water } = inputs;
  const selection = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 4) {
    const src = mask[i + 3] >= threshold ? ground : water;
    selection[i] = src[i];
    selection[i + 1] = src[i + 1];
    selection[i + 2] = src[i + 2];
    selection[i + 3] = 255;
  }
  return { selection, reference: gradeRgba8(selection, width, height, gradeParams) };
}

function asRaster(raster) {
  return { width: raster.width, height: raster.height, data: raster.data };
}

function failLine(prefix, stage, reason) {
  return { pass: false, line: `${prefix} result=FAIL stage=${stage} reason=${reason}` };
}

// One export through the page: transfer, compose, readback, the Node checks and the pass rule (P1). The PNG is written
// through flipRows and the core encoder only when the export passes (C9, C14). Returns the counts line.
async function exportOne(ctx, inputs, size, threshold, gradeParams, options) {
  const { page, sampler, maxTextureSize, outDir } = ctx;
  const { width, height } = size;
  const { prefix, pngName, progress } = options;
  progress.stage = 'size';
  checkExportSize(width, height);
  const availableMb = await memAvailableMb();
  const started = performance.now();
  const n = width * height * 4;
  progress.stage = 'grade';
  const { selection, reference } = referenceOf(inputs, width, height, threshold, gradeParams);
  const ranges = planChunks(n, TRANSFER_MAX_CHUNK_BYTES);
  progress.stage = 'page';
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
    `GeoramaExport.compose(${width}, ${height}, ${threshold}, ${JSON.stringify(gradeParams)})`,
    240_000,
  );
  const texts = [];
  for (const range of ranges) {
    texts.push(await page.evaluate(`GeoramaExport.readSlice(${range.start}, ${range.end})`, 60_000));
  }
  await page.evaluate('GeoramaExport.dispose()', 30_000);
  if (process.env.GEORAMA_EXPORT_MEMCURVE === '1') {
    // Step 3d v2: measure, do not decide. Nothing below changes a refusal; the gate still reads
    // MemAvailable exactly as before. Counts only: megabytes and milliseconds.
    const parts = [];
    for (const waitMs of [0, 2000, 10000, 30000]) {
      if (waitMs > 0) await delay(waitMs);
      parts.push(`+${waitMs / 1000}s=${await memAvailableMb()}MB`);
    }
    const peak = sampler.state.observed ? sampler.state.peakMb : 'NOT_OBSERVED';
    console.log(`MEMCURVE ${prefix} after_dispose ${parts.join(' ')} tree_peak_rss_mb=${peak}`);
  }
  progress.stage = 'grade';
  const out = assembleSlices(n, ranges, texts);
  const outputMatch = fnv1a32(out) === composed.fnv;
  const transferMatch = inputsMatch && outputMatch && composed.bytes === n;
  const total = width * height;
  const firstlightMatch = composed.readbackFnv === fnv1a32(selection);
  const grade = compareGrade(out, reference, width, height);
  const pass = transferMatch && firstlightMatch && grade.maxDiff <= 1 && grade.alphaOk === total;
  let pngBytes = 0;
  if (pass) {
    progress.stage = 'output';
    const png = encodePngRgba8(width, height, flipRows(out, width, height), (raw) => deflateSync(raw));
    pngBytes = png.byteLength;
    await writeFile(path.join(outDir, pngName), png);
  }
  const fields = [
    `size=${width}x${height}`,
    `layers=${LAYERS.length} slices_in=${ranges.length} slices_out=${texts.length}`,
    `firstlight=${firstlightMatch ? 'MATCH' : 'MISMATCH'}`,
    `grade_exact=${grade.exact} grade_diff1=${grade.diff1} grade_diff2plus=${grade.diff2plus} grade_max_diff=${grade.maxDiff}`,
    `alpha_ok=${grade.alphaOk}/${total}`,
    `transfer=${transferMatch ? 'MATCH' : 'MISMATCH'}`,
    `max_texture_size=${maxTextureSize}`,
    `available_mb=${availableMb}`,
    `node_rss_mb=${Math.round(process.memoryUsage().rss / 1048576)}`,
    `tree_peak_rss_mb=${sampler.state.observed ? sampler.state.peakMb : 'NOT_OBSERVED'}`,
    `png_bytes=${pngBytes}`,
    `ms=${Math.round(performance.now() - started)}`,
    `result=${pass ? 'PASS' : 'FAIL'}`,
  ];
  return { pass, line: `${prefix} ${fields.join(' ')}` };
}

async function runLook(ctx) {
  const progress = { stage: 'size' };
  try {
    const inputs = lookInputs(LOOK_SIZE.width, LOOK_SIZE.height);
    const gradeParams = themeToGradeParams(R1_BASE);
    const result = await exportOne(ctx, inputs, LOOK_SIZE, LOOK_THRESHOLD, gradeParams, {
      prefix: 'EXPORT phase=look',
      pngName: 'look-synthetic.png',
      progress,
    });
    console.log(result.line);
    return result.pass ? 0 : 1;
  } catch (error) {
    console.log(
      `EXPORT phase=look result=FAIL stage=${progress.stage} reason=${String(error?.code ?? error?.name ?? 'Error')}`,
    );
    return 1;
  }
}

// One map, in the order of detail Method 5 (C8): read and decode, validate, format (C15), threshold, grade parameters,
// the size and raster checks, the builder with x0 = 0 and y0 = 0 over the full extent, then the export.
async function runMapAt(ctx, index, mapPath) {
  const progress = { stage: 'read' };
  const prefix = `EXPORT phase=maps index=${index}`;
  try {
    const map = readWdMap(new Uint8Array(await readFile(mapPath)));
    progress.stage = 'validate';
    if (validateWdMap(map).length !== 0) return failLine(prefix, 'validate', 'issues');
    progress.stage = 'format';
    for (const layer of ['mask', 'ground', 'waterTint']) {
      if (map[layer].format !== 'RGBA8') return failLine(prefix, 'format', 'format');
    }
    progress.stage = 'threshold';
    const verdict = thresholdFromWaterLevel(map.waterLevel);
    if (verdict.ok !== true) return failLine(prefix, 'threshold', String(verdict.code));
    progress.stage = 'params';
    const gradeParams = themeToGradeParamsClamped(themeInputFor(map.theme));
    progress.stage = 'size';
    const extent = fullMapExtent(map.mask);
    checkFullMapRasters(map.mask, map.ground, map.waterTint);
    progress.stage = 'build';
    const built = buildFirstLightLayers({
      mask: asRaster(map.mask),
      ground: asRaster(map.ground),
      tint: asRaster(map.waterTint),
      threshold: verdict.threshold,
      x0: extent.x0,
      y0: extent.y0,
      width: extent.width,
      height: extent.height,
    });
    const inputs = { mask: built.mask.data, ground: built.ground.data, water: built.water.data };
    return await exportOne(ctx, inputs, extent, verdict.threshold, gradeParams, {
      prefix,
      pngName: `map-${index}.png`,
      progress,
    });
  } catch (error) {
    return failLine(prefix, progress.stage, String(error?.code ?? error?.name ?? 'Error'));
  }
}

function realpathOfNearestExistingAncestor(target) {
  let current = path.resolve(target);
  const missing = [];
  while (!existsSync(current)) {
    missing.unshift(path.basename(current));
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const real = realpathSync(current);
  return missing.length > 0 ? path.join(real, ...missing) : real;
}

// True when dir sits outside the repository root (the check tests/corpus/firstlight-extract.test.ts makes).
function outsideRepo(dir) {
  const realOut = realpathOfNearestExistingAncestor(dir);
  const realRoot = realpathOfNearestExistingAncestor(rootDir());
  const relative = path.relative(realRoot, realOut);
  const inside =
    relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  return !inside;
}

// Step 3e: 5 s steps, 7 samples = a 30 s cap, measured against a ~10 s recovery.
const SETTLE_STEP_MS = 5_000;
const SETTLE_SAMPLES = 7;

async function run() {
  const phase = process.env.GEORAMA_EXPORT_PHASE ?? '';
  if (phase !== 'look' && phase !== 'maps') return refuse('GEORAMA_EXPORT_PHASE must be look or maps');
  const gateMb = Number(process.env.GEORAMA_EXPORT_MIN_AVAILABLE_MB ?? '4096');
  if (!Number.isSafeInteger(gateMb) || gateMb < 1) {
    return refuse('GEORAMA_EXPORT_MIN_AVAILABLE_MB must be a positive integer');
  }
  const outDir = process.env.GEORAMA_EXPORT_OUT_DIR ?? '';
  if (outDir === '') return refuse('GEORAMA_EXPORT_OUT_DIR is not set');
  if (!outsideRepo(outDir)) return refuse('GEORAMA_EXPORT_OUT_DIR must sit outside the repository root');
  let mapList = [];
  if (phase === 'maps') {
    const listPath = process.env.GEORAMA_EXPORT_MAP_LIST ?? '';
    if (listPath === '') return refuse('GEORAMA_EXPORT_MAP_LIST is not set');
    let parsed = null;
    try {
      parsed = JSON.parse(await readFile(listPath, 'utf8'));
    } catch {
      return refuse('GEORAMA_EXPORT_MAP_LIST is not readable JSON');
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((item) => typeof item === 'string')) {
      return refuse('GEORAMA_EXPORT_MAP_LIST must be a non-empty JSON array of strings');
    }
    mapList = parsed;
  }
  const availableMb = await memAvailableMb();
  console.log(`MEMORY available_mb=${availableMb} gate_mb=${gateMb} phase=${phase}`);
  if (availableMb < gateMb) return refuse('available memory is below the gate; nothing was launched');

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
    await mkdir(outDir, { recursive: true });
    const ctx = { page, sampler, maxTextureSize: installed.maxTextureSize, outDir };
    if (phase === 'look') return await runLook(ctx);
    for (let index = 0; index < mapList.length; index++) {
      // Step 3e: a finished export holds ~2.4 GB for about ten seconds (measured 2026-11-02).
      // After the first map, let the reading settle before the gate judges it. The first map is
      // gated exactly as before, and the threshold never changes.
      if (index > 0) {
        const readings = [await memAvailableMb()];
        while (settleMemory(readings, gateMb).ok !== true && readings.length < SETTLE_SAMPLES) {
          await delay(SETTLE_STEP_MS);
          readings.push(await memAvailableMb());
        }
        const settled = settleMemory(readings, gateMb);
        console.log(`EXPORT phase=maps index=${index} settle readings_mb=${readings.join(',')} settled=${String(settled.ok === true)} samples=${readings.length}`);
        if (settled.ok !== true) {
          const last = readings[readings.length - 1];
          console.log(`EXPORT phase=maps index=${index} result=FAIL stage=memory reason=below last_mb=${last} gate_mb=${gateMb}`);
          return 1;
        }
      }
      const verdict = checkMemoryGate(await memAvailableMb(), gateMb);
      if (!verdict.ok) {
        console.log(`EXPORT phase=maps index=${index} result=FAIL stage=memory reason=${verdict.code}`);
        return 1;
      }
      const result = await runMapAt(ctx, index, mapList[index]);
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

if (process.env.GEORAMA_EXPORT_MAPS !== '1') {
  console.log('FAIL harness: GEORAMA_EXPORT_MAPS is not set (the owner names this run)');
  process.exitCode = 1;
} else {
  const overall = setTimeout(() => {
    console.log('FAIL harness: overall timeout');
    process.exit(1);
  }, OVERALL_MS);
  overall.unref?.();
  try {
    process.exitCode = await run();
  } catch (error) {
    console.log(`FAIL harness: reason=${String(error?.code ?? error?.name ?? 'Error')}`);
    process.exitCode = 1;
  }
}
