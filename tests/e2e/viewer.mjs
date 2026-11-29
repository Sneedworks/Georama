// Card 2.1 hidden viewer run: launches the hidden app, opens one map through the shell's
// own open path, and checks that the canvas actually drew something and that the save path
// produces PNG bytes. Counts only: no map name, no path, no label text is printed.
//
// Env-gated: refuses without GEORAMA_VIEWER=1 (the owner enables each hidden run) and
// without GEORAMA_VIEWER_MAP, the one path this run is allowed to open.
import { setTimeout as delay } from 'node:timers/promises';
import { connect, launchApp, targetAt } from './harness.mjs';

const OVERALL_MS = 600_000;
const LOAD_MS = 240_000;

/** Distinct colours in a strided sample of the visible canvas, plus the PNG byte length. */
/** Counts the synthetic border's exact magenta and reports where it landed, in canvas pixels. */
function magentaProbe() {
  const canvas = document.querySelector('canvas.view');
  if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, code: 'canvas' };
  const context = canvas.getContext('2d');
  if (context === null) return { ok: false, code: 'context' };
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  let count = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 255 && data[i + 3] === 255) {
        count += 1;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return { ok: true, count, x0, y0, x1, y1 };
}

/** Counts the synthetic label's exact cyan and reports where it landed, in canvas pixels. */
function cyanProbe() {
  const canvas = document.querySelector('canvas.view');
  if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, code: 'canvas' };
  const context = canvas.getContext('2d');
  if (context === null) return { ok: false, code: 'context' };
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  let count = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i] === 0 && data[i + 1] === 255 && data[i + 2] === 255) {
        count += 1;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return { ok: true, count, x0, y0, x1, y1 };
}

function canvasProbe() {
  const canvas = document.querySelector('canvas.view');
  if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, code: 'canvas' };
  const context = canvas.getContext('2d');
  if (context === null) return { ok: false, code: 'context' };
  const { width, height } = canvas;
  if (width < 1 || height < 1) return { ok: false, code: 'size' };
  const data = context.getImageData(0, 0, width, height).data;
  const seen = new Set();
  const stride = Math.max(4, Math.floor((width * height) / 20000) * 4);
  let opaque = 0;
  for (let i = 0; i + 3 < data.length; i += stride) {
    if (data[i + 3] > 0) opaque++;
    seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    if (seen.size > 512) break;
  }
  const png = canvas.toDataURL('image/png');
  const base64 = png.startsWith('data:image/png;base64,') ? png.slice('data:image/png;base64,'.length) : '';
  return { ok: true, width, height, distinctColours: seen.size, sampledOpaque: opaque, pngBytes: Math.floor((base64.length * 3) / 4) };
}

async function main() {
  if ((process.env.GEORAMA_VIEWER ?? '') !== '1') {
    console.log('FAIL harness: GEORAMA_VIEWER is not set (the owner enables each hidden run)');
    return 1;
  }
  if ((process.env.GEORAMA_VIEWER_MAP ?? '') === '') {
    console.log('FAIL harness: GEORAMA_VIEWER_MAP is not set');
    return 1;
  }
  // Card 2.2 label-cache proof (detail v3.1, T5): the proof counts the exact colours of both synthetic
  // marks, so this mode needs both. Refused here, before anything launches.
  const labelCacheMode = (process.env.GEORAMA_VIEWER_LABELCACHE ?? '') === '1';
  if (labelCacheMode && ((process.env.GEORAMA_VIEWER_BOX ?? '') === '' || (process.env.GEORAMA_VIEWER_LABEL ?? '') === '')) {
    console.log('FAIL harness: LABELCACHE mode needs GEORAMA_VIEWER_BOX and GEORAMA_VIEWER_LABEL');
    return 1;
  }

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
    const ready = Date.now() + 10_000;
    while (Date.now() < ready && !(await page.evaluate('document.readyState === "complete"', 30_000))) {
      await delay(100);
    }

    // The shell opens the one allowed map itself, through the same IPC path the button uses.
    // Building the layers is synchronous on the page's main thread, so a poll can be queued
    // behind it; each poll therefore gets a long timeout and a timeout means "still busy".
    const started = Date.now();
    const deadline = started + LOAD_MS;
    let state = { loaded: false };
    let busyPolls = 0;
    while (Date.now() < deadline) {
      try {
        state = await page.evaluate('window.__viewerState ? window.__viewerState() : { loaded: false }', 120_000);
      } catch (error) {
        if (!String(error?.message ?? '').includes('timed out')) throw error;
        busyPolls += 1;
        state = { loaded: false };
      }
      if (state.loaded === true) break;
      await delay(250);
    }
    console.log(`LOAD elapsed_ms=${Date.now() - started} busy_polls=${busyPolls}`);
    console.log(`STATE loaded=${state.loaded === true} mapW=${state.mapW ?? 0} mapH=${state.mapH ?? 0} canvas=${state.width ?? 0}x${state.height ?? 0} status=${String(state.status ?? '')}`);
    if (state.loaded !== true) {
      console.log('FAIL viewer: the map never loaded');
      return 1;
    }

    // Card 2.2 label-cache proof (detail v3.1, T5): the load callback runs the proof before it
    // schedules the first paint, so the result is ready once the page reports the map loaded. The
    // poll stays busy-tolerant, and a short wait lets that paint land before the mark probes run.
    let proof = null;
    let proofBusy = 0;
    if (labelCacheMode) {
      const proofDeadline = Date.now() + 240_000;
      while (Date.now() < proofDeadline) {
        try {
          proof = await page.evaluate('window.__labelCacheProof ?? null', 120_000);
        } catch (error) {
          if (!String(error?.message ?? '').includes('timed out')) throw error;
          proofBusy += 1;
          proof = null;
        }
        if (proof !== null) break;
        await delay(250);
      }
      console.log(`PROOF_WAIT busy_polls=${proofBusy} ready=${proof !== null}`);
      await delay(500);
    }

    // Facts about the document we are attached to, printed whether or not the map loaded.
    const diag = await page.evaluate(`(() => ({
      href: location.href.slice(0, 40),
      title: document.title.slice(0, 40),
      hook: typeof window.georamaTest,
      reporter: typeof window.__viewerState,
      body: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 80),
    }))()`, 30_000);
    console.log(`DIAG href=${diag.href} title=${diag.title} hook=${diag.hook} reporter=${diag.reporter} body="${diag.body}"`);
    if (state.phase !== undefined) console.log(`PHASE ${String(state.phase).slice(0, 80)}`);

    const probe = await page.evaluate(`(${canvasProbe.toString()})()`, 180_000);
    if (probe.ok !== true) {
      console.log(`FAIL viewer: ${probe.code}`);
      return 1;
    }
    if ((process.env.GEORAMA_VIEWER_BOX ?? '') !== '') {
      // The synthetic border is the only source of exact magenta in the frame.
      const mark = await page.evaluate(`(${magentaProbe.toString()})()`, 120_000);
      console.log(`BOXES magenta_pixels=${mark.count} bbox=${mark.x0},${mark.y0},${mark.x1},${mark.y1} canvas=${mark.ok ? 'ok' : mark.code}`);
      if (mark.count === 0) {
        console.log('FAIL viewer: the synthetic border did not reach the frame');
        return 1;
      }
    }

    if ((process.env.GEORAMA_VIEWER_LABEL ?? '') !== '') {
      // The synthetic label is the only source of exact cyan in the frame.
      const mark = await page.evaluate(`(${cyanProbe.toString()})()`, 120_000);
      console.log(`LABEL cyan_pixels=${mark.count} bbox=${mark.x0},${mark.y0},${mark.x1},${mark.y1} canvas=${mark.ok ? 'ok' : mark.code}`);
      if (mark.count === 0) {
        console.log('FAIL viewer: the synthetic label did not reach the frame');
        return 1;
      }
    }

    if (labelCacheMode) {
      if (proof === null) {
        console.log(`FAIL viewer: the label-cache proof did not finish (busy_polls=${proofBusy})`);
        return 1;
      }
      if (proof.error !== undefined) {
        console.log(`FAIL viewer: the label-cache proof threw code=${proof.error}`);
        return 1;
      }
      console.log(`LABELCACHE frames=${proof.frames} label_computes=${proof.labelComputes} label_hits=${proof.labelHits} box_computes=${proof.boxComputes} box_hits=${proof.boxHits} magenta_frames=${proof.magentaFrames} cyan_frames=${proof.cyanFrames} mismatched_frames=${proof.mismatchedFrames} mismatched_bytes=${proof.mismatchedBytes} determinism_mismatch=${proof.determinismMismatch}`);
      console.log(`PRECONDITION ${proof.precondition} busy_polls=${proofBusy}`);
      const expected = { frames: 6, labelComputes: 3, labelHits: 3, boxComputes: 3, boxHits: 3, magentaFrames: 6, cyanFrames: 6, mismatchedFrames: 0, mismatchedBytes: 0, determinismMismatch: 0 };
      const differs = Object.keys(expected).filter((key) => proof[key] !== expected[key]);
      if (proof.precondition !== 'none' || differs.length > 0) {
        console.log(`FAIL viewer: the label-cache proof did not match (differs=${differs.join(',') || 'none'})`);
        return 1;
      }
      console.log('PASS viewer: label-cache proof matched every expected count');
      return 0;
    }
    console.log(`CANVAS ${probe.width}x${probe.height} distinct_colours=${probe.distinctColours} sampled_opaque=${probe.sampledOpaque} png_bytes=${probe.pngBytes}`);
    const failures = [];
    if (probe.distinctColours < 2) failures.push('blank canvas');
    if (probe.sampledOpaque < 1) failures.push('nothing opaque');
    if (probe.pngBytes < 1024) failures.push('png too small');
    if (failures.length > 0) {
      console.log(`FAIL viewer: ${failures.join(', ')}`);
      return 1;
    }
    console.log('PASS viewer: map drawn and the save path produced PNG bytes');
    return 0;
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
