// Synthetic observational benchmark; no private data. Run both checkouts on the same Node 22 host.
// Usage: node --expose-gc scripts/benchmark-terrain-flow.ts <baseline-checkout>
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
import { accumulateTerrainFlow, type TerrainFlowResult } from '../src/core/terrain/flow.ts';
const old = (await import(pathToFileURL(join(resolve(baseline), 'src/core/terrain/flow.ts')).href)) as typeof import('../src/core/terrain/flow.ts');
function digest(r: TerrainFlowResult): string {
  if (!r.ok) throw new Error(r.code);
  return hash(new Uint8Array(r.downstream.buffer, r.downstream.byteOffset, r.downstream.byteLength)) + ':' +
    hash(new Uint8Array(r.accumulation.buffer, r.accumulation.byteOffset, r.accumulation.byteLength));
}
for (const width of [128, 1024]) {
  const height = width;
  for (const kind of ['random', 'flat', 'slope']) {
    let seed = 0x78bdea31;
    const heights = Float64Array.from({ length: width * height }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return kind === 'random' ? seed / 4294967296 : kind === 'flat' ? 1 : -i;
    });
    const opts = {width, height, heights};
    console.log(JSON.stringify({width, height, kind, eliminatedScratchBytes: 3 * heights.length}));
    measure(kind + '-' + width, () => old.accumulateTerrainFlow(opts), () => accumulateTerrainFlow(opts), digest);
  }
}
