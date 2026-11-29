import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { decodeGcpf, encodeGcpf, fastlzDecompress, readGcpfHeader } from '../src/core/formats/gcpf.ts';
import type { GcpfHeader } from '../src/core/formats/gcpf.ts';

type Decompressor = typeof fastlzDecompress;
interface Spike { fastlzDecompress: Decompressor }
const spike = await import(new URL('../spike/gcpf.mjs', import.meta.url).href) as Spike;

function hex(bytes: Uint8Array): string { return Buffer.from(bytes).toString('hex'); }

function firstDifferentBlock(original: Uint8Array, encoded: Uint8Array, before: GcpfHeader, after: GcpfHeader): number {
  for (let i = 0; i < before.blockCount; i++) {
    if (before.compressedSizes[i] !== after.compressedSizes[i]) return i;
    const start = before.blockOffsets[i];
    const other = after.blockOffsets[i];
    for (let k = 0; k < before.compressedSizes[i]; k++) if (original[start + k] !== encoded[other + k]) return i;
  }
  return -1;
}

function roundTripMatches(encoded: Uint8Array, header: GcpfHeader, payload: Uint8Array): boolean {
  // One block of scratch, not another full payload: only one map is live.
  const scratch = new Uint8Array(Math.max(16, Math.min(header.blockSize, header.totalSize)));
  for (let i = 0; i < header.blockCount; i++) {
    const start = i * header.blockSize;
    const expected = i === header.blockCount - 1 ? header.totalSize - start : header.blockSize;
    if (expected === 0) continue;
    const offset = header.blockOffsets[i];
    const size = Math.max(16, expected);
    if (fastlzDecompress(encoded, offset, offset + header.compressedSizes[i], scratch, 0, size) !== size) return false;
    for (let k = 0; k < expected; k++) if (scratch[k] !== payload[start + k]) return false;
  }
  return true;
}

let reportedDifference = false;
function check(file: Uint8Array): { decodeMs: number; encodeMs: number; payloadBytes: number; payloadOk: boolean; identical: boolean; differentBlock: number } {
  const d0 = performance.now();
  const decoded = decodeGcpf(file);
  const decodeMs = performance.now() - d0;
  if (!decoded.footerOk) throw new Error('Missing GCPF footer');
  const e0 = performance.now();
  const encoded = encodeGcpf(decoded.payload, { blockSize: decoded.header.blockSize });
  const encodeMs = performance.now() - e0;
  const header = readGcpfHeader(encoded);
  const payloadOk = roundTripMatches(encoded, header, decoded.payload);
  const identical = Buffer.from(file.buffer, file.byteOffset, file.byteLength).equals(encoded);
  const differentBlock = identical ? -1 : firstDifferentBlock(file, encoded, decoded.header, header);
  if (!identical && !reportedDifference) {
    reportedDifference = true;
    if (differentBlock >= 0) {
      const i = differentBlock;
      const before = decoded.header.blockOffsets[i];
      const after = header.blockOffsets[i];
      console.log(`FIRST-DIFFERENCE block=${i} offset=${before}`);
      console.log(`source64=${hex(decoded.payload.subarray(i * header.blockSize, i * header.blockSize + 64))}`);
      console.log(`expected=${hex(file.subarray(before, before + decoded.header.compressedSizes[i]))}`);
      console.log(`actual=${hex(encoded.subarray(after, after + header.compressedSizes[i]))}`);
    } else console.log('FIRST-DIFFERENCE header/footer only');
  }
  return { decodeMs, encodeMs, payloadBytes: decoded.payload.length, payloadOk, identical, differentBlock };
}

function spikeDecode(file: Uint8Array, header: GcpfHeader): Uint8Array {
  const output = new Uint8Array(header.totalSize);
  const scratch = new Uint8Array(16);
  for (let i = 0; i < header.blockCount; i++) {
    const start = i * header.blockSize;
    const expected = i === header.blockCount - 1 ? header.totalSize - start : header.blockSize;
    if (expected === 0) continue;
    const off = header.blockOffsets[i];
    const short = expected < 16;
    const n = spike.fastlzDecompress(file, off, off + header.compressedSizes[i], short ? scratch : output, short ? 0 : start, short ? 16 : expected);
    if (n !== (short ? 16 : expected)) throw new Error(`Spike size mismatch at block ${i}`);
    if (short) output.set(scratch.subarray(0, expected), start);
  }
  return output;
}

function median(values: number[]): number { return [...values].sort((a, b) => a - b)[1]; }

function benchmark(file: Uint8Array): { ratio: number; current: number; reference: number } {
  const header = readGcpfHeader(file);
  const production = () => decodeGcpf(file).payload;
  const reference = () => spikeDecode(file, header);
  // The reference intentionally does not pay for header validation. Both sides
  // allocate their destination and decode the same already-loaded blocks.
  let sink = 0;
  const run = (fn: () => Uint8Array): number => {
    const t0 = performance.now();
    const output = fn();
    const ms = performance.now() - t0;
    sink ^= output[0] ^ output[output.length - 1];
    return ms;
  };
  run(production);
  run(reference);
  const current: number[] = [];
  const baseline: number[] = [];
  for (let i = 0; i < 3; i++) {
    // Alternate order to reduce scheduling/GC bias.
    if (i % 2 === 0) { current.push(run(production)); baseline.push(run(reference)); }
    else { baseline.push(run(reference)); current.push(run(production)); }
  }
  const a = median(current);
  const b = median(baseline);
  console.log(`BENCHMARK production_ms=[${current.map((n) => n.toFixed(3)).join(',')}] spike_ms=[${baseline.map((n) => n.toFixed(3)).join(',')}] sink=${sink}`);
  return { current: a, reference: b, ratio: a / b };
}

const list = process.argv[2];
if (!list) throw new Error('Usage: node scripts/gcpf-check.ts <list.txt>');
const lines = readFileSync(list, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
const unique = new Map<string, { path: string; size: number }>();
for (const path of lines) {
  const size = statSync(path).size;
  const key = `${basename(path)}\0${size}`;
  if (!unique.has(key)) unique.set(key, { path, size });
}
const entries = [...unique.values()];
if (entries.length === 0) throw new Error('Map list is empty');
const largest = entries.reduce((a, b) => a.size >= b.size ? a : b);
let exact = 0;
let payloads = 0;
let errors = 0;
let totalBytes = 0;
let decodeMs = 0;
let encodeMs = 0;
let bench: ReturnType<typeof benchmark> | undefined;
console.log(`CORPUS listed=${lines.length} unique=${entries.length} dedupe=basename+size`);
for (const entry of entries) {
  try {
    const file = readFileSync(entry.path); // Excluded from all timings.
    const result = check(file); // No file/payload/output references escape check.
    totalBytes += result.payloadBytes;
    decodeMs += result.decodeMs;
    encodeMs += result.encodeMs;
    if (result.payloadOk) payloads++;
    if (result.identical) exact++;
    const status = !result.payloadOk ? 'PAYLOAD-MISMATCH' : result.identical ? 'ok' : `BYTES-DIFFER@block ${result.differentBlock}`;
    console.log(`${status} ${entry.path} file=${entry.size} payload=${result.payloadBytes} decode=${result.decodeMs.toFixed(3)}ms encode=${result.encodeMs.toFixed(3)}ms`);
    if (entry === largest) {
      console.log(`LARGEST ${entry.path} file=${entry.size} payload=${result.payloadBytes}`);
      bench = benchmark(file);
      console.log(`LARGEST-MEDIAN production=${bench.current.toFixed(3)}ms spike=${bench.reference.toFixed(3)}ms ratio=${bench.ratio.toFixed(3)}x (one warm-up + median of 3, same process, no file I/O)`);
    }
  } catch (error) {
    errors++;
    console.error(`ERROR ${entry.path}: ${error instanceof Error ? error.stack : String(error)}`);
  }
}
console.log(`TOTAL unique=${entries.length} payload-exact=${payloads}/${entries.length} byte-identical=${exact}/${entries.length} errors=${errors}`);
console.log(`THROUGHPUT payload=${(totalBytes / 1e6).toFixed(3)}MB decode=${(totalBytes / 1e6 / (decodeMs / 1000)).toFixed(3)}MB/s encode=${(totalBytes / 1e6 / (encodeMs / 1000)).toFixed(3)}MB/s decode_ms=${decodeMs.toFixed(3)} encode_ms=${encodeMs.toFixed(3)}`);
if (bench) console.log(`LARGEST-FINAL production=${bench.current.toFixed(3)}ms spike=${bench.reference.toFixed(3)}ms ratio=${bench.ratio.toFixed(3)}x limit=1.500x`);
console.log(`PEAK-RSS ${(process.resourceUsage().maxRSS / 1024).toFixed(3)}MiB (${process.resourceUsage().maxRSS}KiB)`);
if (errors || payloads !== entries.length || exact !== entries.length || !bench || bench.ratio > 1.5) process.exitCode = 1;
