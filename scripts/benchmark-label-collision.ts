// Synthetic label collision benchmark. Usage: node --expose-gc scripts/benchmark-label-collision.ts <baseline-checkout>
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { selectNonOverlappingLabels, type LabelBox } from '../src/core/labels/collision.ts';
if (!process.argv[2]) throw new Error('Provide baseline checkout path');
const old = (await import(pathToFileURL(join(resolve(process.argv[2]), 'src/core/labels/collision.ts')).href)) as typeof import('../src/core/labels/collision.ts');
const hash = (result: ReturnType<typeof selectNonOverlappingLabels>) => createHash('sha256').update(JSON.stringify(result)).digest('hex');
console.log(`Node ${process.version} ${process.platform}/${process.arch}; 4 warmups, 7 alternating samples; GC outside timing if exposed`);
for (const count of [32, 1024, 4096]) {
  for (const kind of ['sparse', 'dense', 'mixed', 'stripes']) {
    let seed = 0x7d263ed3;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const boxes: LabelBox[] = Array.from({length: count}, (_, i) => {
      if (kind === 'dense') return {x: 0, y: 0, width: 2, height: 2};
      if (kind === 'stripes') return {x: 0, y: i * 2, width: 10000, height: 2};
      if (kind === 'mixed') return {x: random() * 256, y: random() * 256, width: 1 + random() * 8, height: 1 + random() * 8};
      return {x: (i % 64) * 4, y: Math.floor(i / 64) * 4, width: 2, height: 2};
    });
    const expected = old.selectNonOverlappingLabels(boxes);
    const digest = hash(expected);
    const times = [[], []] as [number[], number[]];
    const funcs = [old.selectNonOverlappingLabels, selectNonOverlappingLabels];
    for (let i = 0; i < 11; i++) {
      for (const k of i % 2 === 0 ? [0, 1] : [1, 0]) {
        global.gc?.();
        const start = performance.now();
        const result = funcs[k](boxes);
        const elapsed = performance.now() - start;
        if (hash(result) !== digest) throw new Error('output mismatch');
        if (i >= 4) times[k].push(elapsed);
      }
    }
    times.forEach(t => t.sort((a,b) => a-b));
    console.log(JSON.stringify({kind, count, accepted: expected.ok ? expected.accepted.length : null, baselineMs: times[0][3], optimizedMs: times[1][3], samplesMs: times, sha256: digest}));
  }
}
