// Opt-in local CLI probe. Never upload the source map or generated evidence.
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseCrop, prepareMapPreview, readLocalMap } from '../helpers/real-map-firstlight.ts';

const args = process.argv.slice(2);
if ((args.length !== 1 && args.length !== 2) || !/\.wonderdraft_map$/i.test(args[0] ?? '')) {
  console.error('Usage: node tests/e2e/real-map-firstlight.mjs <map.wonderdraft_map> [x,y,width,height]');
  process.exit(2);
}
let preview;
try {
  const crop = args.length === 2 ? parseCrop(args[1]) : undefined;
  const map = await readLocalMap(args[0]);
  console.log(`LOCAL MAP VERSION ${map.version} (terrain preview only)`);
  preview = prepareMapPreview(map, crop);
} catch (error) {
  // Errors may include private paths or map details. Keep them in the local terminal.
  console.error(`FAIL local map extraction: ${error.message}`);
  process.exit(1);
}
const { width, height, threshold, layers, mode } = preview;
const output = await mkdtemp(path.join(os.tmpdir(), 'georama-real-map-firstlight-'));
const input = path.join(output, 'input');
await mkdir(input);
await writeFile(path.join(input, 'meta.json'), JSON.stringify({ width, height, threshold }));
for (const name of ['mask', 'ground', 'water']) {
  await writeFile(path.join(input, `${name}.rgba`), layers[name].data);
}
console.log(`LOCAL PREVIEW OUTPUT ${output}`);
console.log(`LOCAL PREVIEW MODE ${mode} (terrain only)`);
process.env.GEORAMA_FIRSTLIGHT_DIR = input;
process.env.GEORAMA_FIRSTLIGHT_OUT = output;
delete process.env.GEORAMA_GPU_ONLY;
delete process.env.GEORAMA_SDF_TIMING_SIZES;
await import('./gl.mjs');
