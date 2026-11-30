// Synthetic observational benchmark; no private data. Run both checkouts on the same Node 22 host.
// Usage: node --expose-gc scripts/benchmark-png-export.ts <baseline-checkout>
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const baseline = process.argv[2];
if (!baseline) throw new Error('Provide baseline checkout path');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function measure<T>(name: string, before: () => T, after: () => T, verify: (r: T) => string): void {
  const expected = verify(before());
  if (verify(after()) !== expected) throw new Error(name + ': output mismatch');
  const times = [[], []] as [number[], number[]];
  const funcs = [before, after];
  for (let i = 0; i < 11; i++) {
    for (const k of i % 2 === 0 ? [0, 1] : [1, 0]) {
      global.gc?.();
      const start = performance.now();
      const result = funcs[k]();
      const elapsed = performance.now() - start;
      if (verify(result) !== expected) throw new Error(name + ': output mismatch');
      if (i >= 4) times[k].push(elapsed);
    }
  }
  times.forEach(t => t.sort((a, b) => a - b));
  console.log(JSON.stringify({name, baselineMs: times[0][3], optimizedMs: times[1][3], samplesMs: times, sha256: expected}));
}
console.log(`Node ${process.version} ${process.platform}/${process.arch}; 4 warmups, 7 alternating samples; GC outside timing if exposed`);
import { deflateSync } from 'node:zlib';
import { encodePngRgba8 } from '../src/core/export/png.ts';
const old = (await import(pathToFileURL(join(resolve(baseline), 'src/core/export/png.ts')).href)) as typeof import('../src/core/export/png.ts');
for (const [width, height] of [[256, 256], [2048, 2048]] as const) {
  const pixels = new Uint8Array(width * height * 4);
  let seed = 0x2545f491;
  for (let n = 0; n < pixels.length; n++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; pixels[n] = seed >>> 24; }
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const compressed = deflateSync(raw);
  const cached = () => compressed;
  const opts = { idatChunkBytes: 1048576 };
  console.log(JSON.stringify({width, height, compressedBytes: compressed.length, eliminatedChunkBackingBytes: compressed.length + 12 * Math.ceil(compressed.length / opts.idatChunkBytes) + 37}));
  measure('cached-deflate-' + width, () => old.encodePngRgba8(width, height, pixels, cached, opts), () => encodePngRgba8(width, height, pixels, cached, opts), hash);
  measure('full-deflate-' + width, () => old.encodePngRgba8(width, height, pixels, deflateSync, opts), () => encodePngRgba8(width, height, pixels, deflateSync, opts), hash);
}
