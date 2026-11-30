// Generate a synthetic archipelago with the real portable first-light layer
// builder, then execute the existing strict GPU suite and first-light probe.
// No private maps, assets, renderer IPC or application code changes.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildFirstLightLayers } from '../../src/core/firstlight/layers.ts';

const width = 384;
const height = 256;
const threshold = 128;
const mask = new Uint8Array(width * height * 4);
const ground = new Uint8Array(mask.length);
const tint = new Uint8Array(mask.length);

// Deliberately asymmetric geometry and colour fields reveal orientation errors.
const islands = [[112, 113, 72, 63], [241, 94, 57, 40], [267, 187, 36, 24], [74, 211, 24, 14]];
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    const ripple = 0.14 * Math.sin(x * 0.17) * Math.cos(y * 0.19) + 0.07 * Math.sin((x + y) * 0.41);
    const land = islands.some(([cx, cy, rx, ry]) =>
      ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1 + ripple);
    mask[offset + 3] = land ? 255 : 0;
    const relief = Math.round(12 * Math.sin(x * 0.08) * Math.cos(y * 0.09));
    ground.set([152 + relief, 173 + relief, 103 + relief, 255], offset);
    tint.set([18, 98, 128, Math.round(45 + 22 * Math.sin(y * 0.04))], offset);
  }
}

const raster = data => ({ width, height, data });
const layers = buildFirstLightLayers({
  mask: raster(mask), ground: raster(ground), tint: raster(tint),
  threshold, x0: 0, y0: 0, width, height,
});
if (!layers.stats.land || !layers.stats.water || !layers.stats.coastLand || !layers.stats.coastWater) {
  throw new Error('Synthetic fixture must exercise both terrain classes and coastline');
}

const output = await mkdtemp(path.join(os.tmpdir(), 'georama-synthetic-firstlight-'));
const input = path.join(output, 'input');
await mkdir(input);
await writeFile(path.join(input, 'meta.json'), JSON.stringify({ width, height, threshold }));
for (const name of ['mask', 'ground', 'water']) {
  await writeFile(path.join(input, `${name}.rgba`), layers[name].data);
}
console.log(`SYNTHETIC OUTPUT ${output}`);
console.log(`SYNTHETIC LAYERS ${JSON.stringify(layers.stats)}`);
process.env.GEORAMA_FIRSTLIGHT_DIR = input;
process.env.GEORAMA_FIRSTLIGHT_OUT = output;
delete process.env.GEORAMA_GPU_ONLY;
delete process.env.GEORAMA_SDF_TIMING_SIZES;
// Do not inherit opt-in real-map, symbol or texture inputs from the shell.
for (const name of ['GEORAMA_REALMAP_DIR', 'GEORAMA_SYMBOLS_DIR', 'GEORAMA_SYMBOLS_OUT', 'GEORAMA_TEXTURE_DIR']) {
  delete process.env[name];
}
// Existing gl.mjs checks all default cases, real-GPU capability, exact pixels
// and orientation before declaring success. It owns the Electron lifecycle.
await import('./gl.mjs');
