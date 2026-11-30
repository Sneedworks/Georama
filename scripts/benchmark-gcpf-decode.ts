// Synthetic GCPF decode benchmark. Usage: node --expose-gc scripts/benchmark-gcpf-decode.ts <baseline-checkout>
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeGcpf, encodeGcpf } from '../src/core/formats/gcpf.ts';
if (!process.argv[2]) throw new Error('Provide baseline checkout path');
const old = (await import(pathToFileURL(join(resolve(process.argv[2]), 'src/core/formats/gcpf.ts')).href)) as typeof import('../src/core/formats/gcpf.ts');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
console.log(`Node ${process.version} ${process.platform}/${process.arch}; 4 warmups, 7 alternating samples; GC outside timing if exposed`);
for (const length of [256 * 1024, 4 * 1024 * 1024]) {
  for (const kind of ['run', 'periodic', 'mixed', 'noise']) {
    let seed = 0x7d263ed3;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 24; };
    const source = Uint8Array.from({ length }, (_, i) =>
      kind === 'run' ? 42 : kind === 'periodic' ? i % 97 :
        kind === 'mixed' && i % 4096 < 3072 ? 42 : random());
    const encoded = encodeGcpf(source);
    const expected = hash(source);
    const times = [[], []] as [number[], number[]];
    const funcs = [old.decodeGcpf, decodeGcpf];
    for (let i = 0; i < 11; i++) {
      for (const k of i % 2 === 0 ? [0, 1] : [1, 0]) {
        global.gc?.();
        const start = performance.now();
        const result = funcs[k](encoded);
        const elapsed = performance.now() - start;
        if (hash(result.payload) !== expected) throw new Error('output mismatch');
        if (i >= 4) times[k].push(elapsed);
      }
    }
    times.forEach(t => t.sort((a,b) => a-b));
    console.log(JSON.stringify({kind, length, encodedBytes: encoded.length, baselineMs: times[0][3], optimizedMs: times[1][3], samplesMs: times, sha256: expected}));
  }
}
