// Card 2.10 RED for detail v9 (docs/plans/2026-11-07-card-2.10-save.md, commit ca0b7b6; parent e115cba, v8).
// Base: task/card-2.10-save at 54ed710 (the S2 move commit). Its code differs from master 44d3c10 in
// comments only. Covers cases A1 to A46 (A39 to A46 added by the S4r RED revision of 2026-11-25; A27's
// unchanged-model outcome corrected to the detail's stage (4) reading by the S4s revision). Synthetic fixtures only; no map-derived figures.
// RED: src/core/save/save-map.ts does not exist yet, so every test fails at collection.
// RED approval and its commit are recorded in the owner decision log, not in this file.
import { readFileSync } from 'fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LabelEditor } from '../../src/core/edit/label-edit.ts';
import { GcpfError, decodeGcpf, encodeGcpf } from '../../src/core/formats/gcpf.ts';
import {
  GdDict,
  GdMath,
  GdObject,
  decodeStoreVar,
  decodeVariant,
  encodeStoreVar,
  encodeVariant,
} from '../../src/core/formats/godot-var.ts';
import type { DecodeOptions, GdValue } from '../../src/core/formats/godot-var.ts';
import { wdMapFromGd } from '../../src/core/formats/wonderdraft-map.ts';
import type { WdMap } from '../../src/core/formats/wonderdraft-map.ts';
import { readWdMap, validateWdMap, writeWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';
import * as saveModule from '../../src/core/save/save-map.ts';
import { SAVE_LIMITS, saveMap } from '../../src/core/save/save-map.ts';
import type { SaveCode, SaveOptions, SaveVerdict } from '../../src/core/save/save-map.ts';

// Test-side hooks for the vi.mock wrappers below. Each wrapper calls the real function unless a hook is armed.
const hooks = vi.hoisted(() => ({
  writer: null as null | ((map: WdMap, real: (m: WdMap) => Uint8Array) => Uint8Array),
  readerThrowOnce: false,
  encodeCalls: 0,
  encodeThrowOnce: false,
  decodeThrowOnce: false,
  toGdCalls: 0,
}));

vi.mock('../../src/core/formats/godot-var.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core/formats/godot-var.ts')>();
  return {
    ...actual,
    encodeStoreVar: (value: GdValue) => {
      hooks.encodeCalls += 1;
      if (hooks.encodeThrowOnce) {
        hooks.encodeThrowOnce = false;
        throw new Error('encode stub failure');
      }
      return actual.encodeStoreVar(value);
    },
    decodeStoreVar: (payload: Uint8Array, opts?: DecodeOptions) => {
      if (hooks.decodeThrowOnce) {
        hooks.decodeThrowOnce = false;
        throw new Error('decode stub failure');
      }
      return actual.decodeStoreVar(payload, opts);
    },
  };
});

vi.mock('../../src/core/formats/wonderdraft-map.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core/formats/wonderdraft-map.ts')>();
  return {
    ...actual,
    wdMapToGd: (map: WdMap) => {
      hooks.toGdCalls += 1;
      return actual.wdMapToGd(map);
    },
  };
});

vi.mock('../../src/core/formats/wonderdraft-map-file.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core/formats/wonderdraft-map-file.ts')>();
  return {
    ...actual,
    writeWdMap: (map: WdMap) => (hooks.writer ? hooks.writer(map, actual.writeWdMap) : actual.writeWdMap(map)),
    readWdMap: (file: Uint8Array) => {
      if (hooks.readerThrowOnce) {
        hooks.readerThrowOnce = false;
        throw new Error('read stub failure');
      }
      return actual.readWdMap(file);
    },
  };
});

beforeEach(() => {
  hooks.writer = null;
  hooks.readerThrowOnce = false;
  hooks.encodeCalls = 0;
  hooks.encodeThrowOnce = false;
  hooks.decodeThrowOnce = false;
  hooks.toGdCalls = 0;
});

interface Refusal {
  readonly code: SaveCode;
  readonly at?: string;
  readonly message?: string;
  readonly cause?: string;
}

function refused(v: SaveVerdict): Refusal {
  if (v.ok) throw new Error('expected a refusal, got bytes');
  return v;
}

function mustOk(v: SaveVerdict): Uint8Array {
  if (!v.ok) throw new Error(`expected ok, got ${v.code}${v.at !== undefined ? ` at ${v.at}` : ''}`);
  return v.bytes;
}

function newMap(): WdMap {
  return wdMapFromGd(makeSyntheticRoot());
}

// The valid map and its source bytes b = writeWdMap(valid map). The map to edit is read back from b.
function sourceOf(): { b: Uint8Array; map: WdMap } {
  const b = writeWdMap(newMap());
  return { b, map: readWdMap(b) };
}

function byteEq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

// Bit-exact model key: numbers are compared by their 64-bit pattern (so -0 and each NaN payload differ),
// bigint, typed arrays, GdDict, GdObject and GdMath stay distinct, and plain objects compare sorted keys.
const f64 = new DataView(new ArrayBuffer(8));

function bitsOf(n: number): string {
  f64.setFloat64(0, n, true);
  return f64.getBigUint64(0, true).toString(16);
}

function keyOf(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bitsOf(v)}`;
  if (typeof v === 'bigint') return `i:${v.toString()}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (v instanceof Uint8Array || v instanceof Int32Array || v instanceof Float32Array) {
    return `${v.constructor.name}:[${Array.from(v).map((x) => String(x)).join(',')}]`;
  }
  if (Array.isArray(v)) return `[${v.map(keyOf).join(',')}]`;
  if (v instanceof GdDict) {
    return `D${v.shared ? '*' : ''}{${v.entries.map(([k, x]) => `${keyOf(k)}=>${keyOf(x)}`).join(',')}}`;
  }
  if (v instanceof GdObject) {
    return `O(${v.cls}){${v.props.map(([k, x]) => `${JSON.stringify(k)}=>${keyOf(x)}`).join(',')}}`;
  }
  if (v instanceof GdMath) return `M(${v.kind}){${keyOf(Array.from(v.v))}}`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}=>${keyOf(o[k])}`).join(',')}}`;
  }
  return String(v);
}

function modelEqual(a: WdMap, b: WdMap): boolean {
  return keyOf(a) === keyOf(b);
}

describe('card 2.10 A1: no source', () => {
  it('A1 a valid map saved without source bytes returns unverified at / with no bytes, whatever the map holds', () => {
    const plain = newMap();
    const edited = newMap();
    new LabelEditor(edited).setText(0, 'NO SOURCE');
    for (const m of [plain, edited]) {
      const r = saveMap(m);
      const v = refused(r);
      expect(v.code).toBe('unverified');
      expect(v.at).toBe('/');
      expect('bytes' in r).toBe(false);
    }
  });

  it('A1 sub-cases: each invalid cap value, given as maxBytes and as maxVariantBytes, on a save with no source returns unverified at / with no bytes', () => {
    const values: unknown[] = [NaN, Infinity, -Infinity, null, '100', Symbol('cap'), -1, 1.5];
    for (const bad of values) {
      for (const name of ['maxBytes', 'maxVariantBytes'] as const) {
        const opts = { [name]: bad } as unknown as SaveOptions;
        const r = saveMap(newMap(), undefined, opts);
        const v = refused(r);
        expect(v.code).toBe('unverified');
        expect(v.at).toBe('/');
        expect('bytes' in r).toBe(false);
      }
    }
  });
});

describe('card 2.10 A2: validator refusals', () => {
  it('A2 mapWidth NaN and waterStain Infinity are invalid at their own paths, with and without a source, and neither throws', () => {
    const { b } = sourceOf();
    const nan = newMap();
    nan.mapWidth = Number.NaN;
    const inf = newMap();
    inf.waterStain = Number.POSITIVE_INFINITY;
    for (const source of [undefined, b]) {
      for (const [m, at] of [
        [nan, '/mapWidth'],
        [inf, '/waterStain'],
      ] as const) {
        const r = saveMap(m, source);
        expect(refused(r)).toMatchObject({ code: 'invalid', at });
        expect('bytes' in r).toBe(false);
      }
    }
  });
});

describe('card 2.10 A3: writer refusals', () => {
  it('A3 version, float overflow and a pathless GCPF error are invalid with their causes; a cyclic boxes is unverified at /boxes', () => {
    const { b } = sourceOf();

    const v14 = readWdMap(b);
    Object.assign(v14, { version: 14 });
    expect(refused(saveMap(v14, b))).toMatchObject({ code: 'invalid', cause: 'VERSION', at: '/version' });

    const big = readWdMap(b);
    big.waterOffset.x = 1e39;
    expect(refused(saveMap(big, b))).toMatchObject({ code: 'invalid', cause: 'FORMAT', at: '/water_offset' });

    const cyclic = readWdMap(b);
    const loop: GdValue[] = [];
    loop.push(loop);
    cyclic.boxes = loop;
    let writerCalls = 0;
    hooks.writer = (m, real) => {
      writerCalls += 1;
      return real(m);
    };
    hooks.toGdCalls = 0;
    const rc = saveMap(cyclic, b);
    expect(refused(rc)).toMatchObject({ code: 'unverified', at: '/boxes' });
    expect('bytes' in rc).toBe(false);
    expect(hooks.toGdCalls).toBe(0);
    expect(writerCalls).toBe(0);

    const edited = readWdMap(b);
    new LabelEditor(edited).setText(0, 'HEADER CASE');
    hooks.writer = () => {
      throw new GcpfError('HEADER', 'synthetic header failure');
    };
    const rh = saveMap(edited, b);
    expect(refused(rh)).toMatchObject({ code: 'invalid', cause: 'HEADER' });
    expect(refused(rh).at).toBeUndefined();
    expect('bytes' in rh).toBe(false);
  });
});

describe('card 2.10 A4: byte identity', () => {
  it('A4 saving a map read from its own bytes returns those bytes element by element', () => {
    const { b } = sourceOf();
    const out = mustOk(saveMap(readWdMap(b), b));
    expect(out.length).toBe(b.length);
    expect(byteEq(out, b)).toBe(true);
  });
});

describe('card 2.10 A5: model equality after an edit', () => {
  it('A5 an edited label saves ok with changed bytes that re-read to the edited model, including its edited text', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'EDITED LABEL');
    const bytes = mustOk(saveMap(map, b));
    expect(byteEq(bytes, b)).toBe(false);
    const again = readWdMap(bytes);
    expect(again.labels[0]?.text).toBe('EDITED LABEL');
    expect(modelEqual(again, map)).toBe(true);
  });
});

// Mulberry32, as card 2.9's tests use: one deterministic sequence per seed.
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Root-level layout of a store-var payload: [u32 size][u32 dict tag][u32 count], then key/value variants.
interface EntrySpan {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

function rootEntrySpans(payload: Uint8Array): EntrySpan[] {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const count = view.getUint32(8, true);
  const spans: EntrySpan[] = [];
  let off = 12;
  for (let i = 0; i < count; i += 1) {
    const key = decodeVariant(payload, off);
    const value = decodeVariant(payload, key.end);
    if (typeof key.value === 'string') spans.push({ key: key.value, start: key.end, end: value.end });
    off = value.end;
  }
  return spans;
}

// A canonical synthetic source whose first label carries one unknown entry, 'x_note' = 'KEEP'.
function sourceWithLabelExtra(): { map: WdMap; source: Uint8Array } {
  const root = makeSyntheticRoot();
  const labelsPair = root.entries.find((p) => p[0] === 'labels');
  if (labelsPair === undefined) throw new Error('no labels entry');
  const labels = labelsPair[1] as GdValue[];
  const first = labels[0];
  if (!(first instanceof GdDict)) throw new Error('label 0 is not a dict');
  first.entries.push(['x_note', 'KEEP']);
  const source = encodeGcpf(encodeStoreVar(root));
  return { map: readWdMap(source), source };
}

describe('card 2.10 A6: unknown entries', () => {
  it('A6 an edit beside an unknown entry keeps its pair bytes, its layout and the other root entries; unchanged source bytes are returned byte-identically; a shadowing extra is unverified at its unit, with no bytes and no writer call', () => {
    const { map, source } = sourceWithLabelExtra();
    const pairX = concatBytes(encodeVariant('x_note'), encodeVariant('KEEP'));
    new LabelEditor(map).setText(1, 'EDIT ONE');
    const out = mustOk(saveMap(map, source));
    const payloadSrc = decodeGcpf(source).payload;
    const payloadOut = decodeGcpf(out).payload;
    expect(indexOfBytes(payloadOut, pairX)).toBeGreaterThanOrEqual(0);
    expect(keyOf(readWdMap(out).labels[0]?.layout)).toBe(keyOf(map.labels[0]?.layout));
    const outSpans = new Map(rootEntrySpans(payloadOut).map((s) => [s.key, s] as const));
    for (const s of rootEntrySpans(payloadSrc)) {
      if (s.key === 'labels') continue;
      const o = outSpans.get(s.key);
      expect(o).toBeDefined();
      expect(byteEq(payloadSrc.subarray(s.start, s.end), payloadOut.subarray(o!.start, o!.end))).toBe(true);
    }
    expect(byteEq(mustOk(saveMap(readWdMap(source), source)), source)).toBe(true);

    const shadow = readWdMap(source);
    shadow.labels[0]!.extra = [['text', 'SHADOW']];
    let writerCalls = 0;
    hooks.writer = (m, real) => {
      writerCalls += 1;
      return real(m);
    };
    const r = saveMap(shadow, source);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/labels/0/extra' });
    expect('bytes' in r).toBe(false);
    expect(writerCalls).toBe(0);
  });
});

describe('card 2.10 A7: verification bites', () => {
  it('A7 an injected writer that drops a label or truncates the container is unverified at its path, without throwing', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'VERIFY BITES');
    hooks.writer = (m, real) => real({ ...m, labels: m.labels.slice(0, -1) });
    const dropped = saveMap(map, b);
    expect(refused(dropped)).toMatchObject({ code: 'unverified', at: '/labels' });
    expect('bytes' in dropped).toBe(false);
    hooks.writer = (m, real) => real(m).subarray(0, 16);
    const truncated = saveMap(map, b);
    expect(refused(truncated).code).toBe('unverified');
    expect('bytes' in truncated).toBe(false);
  });
});

describe('card 2.10 A8: budgets', () => {
  it('A8 each cap refuses at its stage and passes at its boundary, with the encodeStoreVar counts and writer order the detail gives', () => {
    expect(SAVE_LIMITS.maxVariantBytes).toBe(2 ** 29);
    expect(SAVE_LIMITS.maxBytes).toBe(2 ** 28);
    const { b, map } = sourceOf();
    const payloadLen = decodeGcpf(b).payload.length;
    const sameLen = 'Q'.repeat(map.labels[0]!.text.length);
    const grownText = 'G'.repeat(map.labels[0]!.text.length + 8);

    // Stage (4): the unchanged copy against maxBytes.
    hooks.encodeCalls = 0;
    const r4 = saveMap(readWdMap(b), b, { maxBytes: b.length - 1 });
    expect(refused(r4)).toMatchObject({ code: 'too-large' });
    expect('bytes' in r4).toBe(false);
    expect(hooks.encodeCalls).toBe(0);
    expect(byteEq(mustOk(saveMap(readWdMap(b), b, { maxBytes: b.length })), b)).toBe(true);

    // Stage (5): the source payload against maxVariantBytes, for edits only.
    hooks.encodeCalls = 0;
    const above = readWdMap(b);
    new LabelEditor(above).setText(0, sameLen);
    const r5 = saveMap(above, b, { maxVariantBytes: payloadLen - 1 });
    expect(refused(r5)).toMatchObject({ code: 'too-large' });
    expect('bytes' in r5).toBe(false);
    expect(hooks.encodeCalls).toBe(0);

    // Stage (5) boundary: an edit that keeps the Variant size passes; its encodes are stage (6) and stage (9).
    hooks.encodeCalls = 0;
    const atCap = readWdMap(b);
    new LabelEditor(atCap).setText(0, sameLen);
    const full = mustOk(saveMap(atCap, b, { maxVariantBytes: payloadLen }));
    expect(hooks.encodeCalls).toBe(2);

    // Stage (8): an edit that grows the Variant is refused by the same cap, after the stage (6) encode alone.
    hooks.encodeCalls = 0;
    let writes = 0;
    hooks.writer = (m, real) => {
      writes += 1;
      return real(m);
    };
    const grown = readWdMap(b);
    new LabelEditor(grown).setText(0, grownText);
    const r8 = saveMap(grown, b, { maxVariantBytes: payloadLen });
    expect(refused(r8)).toMatchObject({ code: 'too-large' });
    expect('bytes' in r8).toBe(false);
    expect(hooks.encodeCalls).toBe(1);
    expect(writes).toBe(0);

    // Stage (9): the encoded output against maxBytes, after the writer runs.
    hooks.encodeCalls = 0;
    writes = 0;
    const big = readWdMap(b);
    new LabelEditor(big).setText(0, sameLen);
    const r9 = saveMap(big, b, { maxBytes: full.length - 1 });
    expect(refused(r9)).toMatchObject({ code: 'too-large' });
    expect('bytes' in r9).toBe(false);
    expect(hooks.encodeCalls).toBe(2);
    expect(writes).toBe(1);
  });
});

describe('card 2.10 A9: identity', () => {
  it('A9 the unchanged copy is independent and byte-equal to the supplied source even when canonical re-encoding differs', () => {
    const src = encodeGcpf(encodeStoreVar(makeSyntheticRoot()), { blockSize: 8192 });
    const model = readWdMap(src);
    expect(byteEq(writeWdMap(model), src)).toBe(false);
    const copy = mustOk(saveMap(model, src));
    expect(byteEq(copy, src)).toBe(true);
    expect(copy).not.toBe(src);
    const before = src.slice();
    copy[copy.length - 1] = (copy[copy.length - 1] ?? 0) ^ 0xff;
    expect(byteEq(src, before)).toBe(true);
  });
});

describe('card 2.10 A10: wire narrowing refused', () => {
  it('A10 a waterOffset x the 32-bit wire cannot hold exactly is unverified at its path, with no bytes', () => {
    const { b, map } = sourceOf();
    map.waterOffset = { x: 0.1, y: 0 };
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/waterOffset/x' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A11: surface and boundary', () => {
  it('A11 the runtime exports are exactly SAVE_LIMITS and saveMap, and the source holds no forbidden tokens', () => {
    expect(Object.keys(saveModule).sort()).toEqual(['SAVE_LIMITS', 'saveMap']);
    const src = readFileSync(new URL('../../src/core/save/save-map.ts', import.meta.url), 'utf8');
    for (const token of ['rend' + 'erer', 'elec' + 'tron', 'node' + ':']) expect(src.includes(token)).toBe(false);
    const self = readFileSync(new URL(import.meta.url), 'utf8');
    for (const token of ['rend' + 'erer', 'elec' + 'tron', 'node' + ':']) expect(self.includes(token)).toBe(false);
  });
});

describe('card 2.10 A12: randomised model with a coverage guard', () => {
  for (const seed of [11, 29]) {
    it(`A12 seed ${seed}: 2**10 text edits and moves save ok, re-read to the model, and byte-identical saves follow equal models`, () => {
      const { b, map } = sourceOf();
      const ed = new LabelEditor(map);
      const rnd = prng(seed);
      let textOk = 0;
      let moveOk = 0;
      let noops = 0;
      let indexRefusals = 0;
      let prevKey: string | undefined;
      let prevBytes: Uint8Array | undefined;
      for (let i = 0; i < 2 ** 10; i += 1) {
        const outOfRange = rnd() < 1 / 16;
        const index = outOfRange ? 99 : Math.floor(rnd() * map.labels.length);
        if (rnd() < 0.5) {
          const repeat = rnd() < 1 / 16;
          const text = repeat ? map.labels[index]?.text ?? '' : String.fromCharCode(65 + Math.floor(rnd() * 26));
          const r = ed.setText(index, text);
          if (r.ok) textOk += 1;
          else if (r.code === 'noop') noops += 1;
          else if (r.code === 'index') indexRefusals += 1;
        } else {
          const repeat = rnd() < 1 / 16;
          const x = repeat ? map.labels[index]?.position.x ?? 0 : Math.floor(rnd() * 4096);
          const y = repeat ? map.labels[index]?.position.y ?? 0 : Math.floor(rnd() * 4096);
          const r = ed.moveTo(index, x, y);
          if (r.ok) moveOk += 1;
          else if (r.code === 'noop') noops += 1;
          else if (r.code === 'index') indexRefusals += 1;
        }
        const bytes = mustOk(saveMap(map, b));
        expect(modelEqual(readWdMap(bytes), map)).toBe(true);
        const key = keyOf(map);
        if (prevKey !== undefined && key === prevKey && prevBytes !== undefined) {
          expect(byteEq(bytes, prevBytes)).toBe(true);
        }
        prevKey = key;
        prevBytes = bytes;
      }
      expect(textOk).toBeGreaterThanOrEqual(2 ** 4);
      expect(moveOk).toBeGreaterThanOrEqual(2 ** 4);
      expect(noops).toBeGreaterThanOrEqual(1);
      expect(indexRefusals).toBeGreaterThanOrEqual(1);
    });
  }
});

// The cause a decoder throws, read from its own error code (so the expectation is not guessed).
function codeOf(f: () => unknown): string | undefined {
  try {
    f();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
}

// Same keys in another insertion order: D10's traversal must not depend on insertion order.
function reorderedRootKeys(map: WdMap): WdMap {
  const src = map as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src).sort().reverse()) out[key] = src[key];
  return out as unknown as WdMap;
}

// A source whose root trace integer is in the 32-bit form. The writer writes every integer with the
// 64-bit flag, so the fixture is patched test-side: 12 bytes (header with flag, 8-byte value) become 8.
function int32FormOfTraceSource(): Uint8Array {
  const root = makeSyntheticRoot();
  const trace = root.entries.find((p) => p[0] === 'trace');
  if (trace === undefined) throw new Error('no trace entry');
  trace[1] = 1n;
  const payload = decodeGcpf(encodeGcpf(encodeStoreVar(root))).payload;
  const span = rootEntrySpans(payload).find((s) => s.key === 'trace');
  if (span === undefined) throw new Error('no trace span');
  if (!byteEq(payload.subarray(span.start, span.end), encodeVariant(1n))) throw new Error('trace is not in the 64-bit form');
  const v32 = concatBytes(new Uint8Array([2, 0, 0, 0]), new Uint8Array([1, 0, 0, 0]));
  const patched = concatBytes(payload.subarray(0, span.start), v32, payload.subarray(span.end));
  new DataView(patched.buffer, patched.byteOffset, 4).setUint32(0, patched.length - 4, true);
  return encodeGcpf(patched);
}

describe('card 2.10 A13: malformed source', () => {
  it('A13 non-container and valid-footer invalid-payload sources are invalid at source with their causes, before any write; trailing bytes are FORMAT even for an unchanged model', () => {
    const { b, map } = sourceOf();
    const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const r1 = saveMap(map, junk);
    expect(refused(r1)).toMatchObject({ code: 'invalid', at: 'source', cause: codeOf(() => decodeGcpf(junk)) });
    expect('bytes' in r1).toBe(false);

    const badPayload = encodeGcpf(new Uint8Array([1, 2, 3]));
    const r2 = saveMap(map, badPayload);
    expect(refused(r2)).toMatchObject({
      code: 'invalid',
      at: 'source',
      cause: codeOf(() => decodeStoreVar(new Uint8Array([1, 2, 3]))),
    });
    expect('bytes' in r2).toBe(false);

    const trailing = concatBytes(b, new Uint8Array([0]));
    const r3 = saveMap(readWdMap(b), trailing);
    expect(refused(r3)).toMatchObject({ code: 'invalid', at: 'source', cause: 'FORMAT' });
    expect('bytes' in r3).toBe(false);
  });
});

describe('card 2.10 A14: difference paths', () => {
  it('A14 the first difference in D10 order is /labels/0/text whatever the input key order, although /waterLevel also differs', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'DIFF PATH');
    const chosen = readWdMap(b);
    new LabelEditor(chosen).setText(0, 'DIFFERENT OUTPUT');
    chosen.waterLevel = map.waterLevel + 0.5;
    hooks.writer = (_m, real) => real(chosen);
    expect(refused(saveMap(map, b))).toMatchObject({ code: 'unverified', at: '/labels/0/text' });
    expect(refused(saveMap(reorderedRootKeys(map), b))).toMatchObject({ code: 'unverified', at: '/labels/0/text' });
  });
});

describe('card 2.10 A15: non-canonical source', () => {
  it('A15 a 32-bit-encoded trace integer refuses an edit as unverified at / with the canonicity message; the unchanged copy is still returned', () => {
    const source = int32FormOfTraceSource();
    const m = readWdMap(source);
    new LabelEditor(m).setText(0, 'NON CANON');
    const r = saveMap(m, source);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/' });
    expect(refused(r).message).toMatch(/not canonical/);
    expect('bytes' in r).toBe(false);
    expect(byteEq(mustOk(saveMap(readWdMap(source), source)), source)).toBe(true);
  });

  it('A15 with an edit that also changes trace, the refusal is still at /, because stage (6) precedes stage (7)', () => {
    const source = int32FormOfTraceSource();
    const m = readWdMap(source);
    new LabelEditor(m).setText(0, 'NON CANON TWO');
    m.trace = 2n;
    expect(refused(saveMap(m, source))).toMatchObject({ code: 'unverified', at: '/' });
  });
});

describe('card 2.10 A16: raw unit edit', () => {
  it('A16 a changed trace, from null to 1n, returns unverified at /trace with no bytes', () => {
    const { b, map } = sourceOf();
    map.trace = 1n;
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A17: unknown-entry edit', () => {
  it('A17 a changed unknown entry returns unverified at exactly /labels/0/extra, with no bytes', () => {
    const { map, source } = sourceWithLabelExtra();
    map.labels[0]!.extra = [['x_note', 'CHANGED']];
    const r = saveMap(map, source);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/labels/0/extra' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A18: byte-level unit identity', () => {
  it('A18 after three seeded known edits to the A6 source, each raw root entry and the unknown pair bytes in the output equal those in the source', () => {
    const { map, source } = sourceWithLabelExtra();
    const ed = new LabelEditor(map);
    const rnd = prng(5);
    ed.setText(0, `SEEDED ${Math.floor(rnd() * 1000)}`);
    ed.setText(1, `SEEDED ${Math.floor(rnd() * 1000)}`);
    ed.moveTo(1, Math.floor(rnd() * 4096), Math.floor(rnd() * 4096));
    const out = mustOk(saveMap(map, source));
    const payloadSrc = decodeGcpf(source).payload;
    const payloadOut = decodeGcpf(out).payload;
    const outSpans = new Map(rootEntrySpans(payloadOut).map((s) => [s.key, s] as const));
    let compared = 0;
    for (const s of rootEntrySpans(payloadSrc)) {
      if (s.key === 'labels') continue;
      const o = outSpans.get(s.key);
      expect(o).toBeDefined();
      expect(byteEq(payloadSrc.subarray(s.start, s.end), payloadOut.subarray(o!.start, o!.end))).toBe(true);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(0);
    const pairX = concatBytes(encodeVariant('x_note'), encodeVariant('KEEP'));
    expect(indexOfBytes(payloadSrc, pairX)).toBeGreaterThanOrEqual(0);
    expect(indexOfBytes(payloadOut, pairX)).toBeGreaterThanOrEqual(0);
  });
});

// A float64 NaN whose low word is the payload; a NaN made from a JS number may lose its payload, so the
// bits are checked in the payload bytes (A20).
function float64NaN(payload: number): number {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setBigUint64(0, 0x7ff8000000000000n | BigInt(payload), true);
  return dv.getFloat64(0, true);
}

// A Vector2 whose first float32 element has the given NaN bits, set through a Uint32Array view (A21).
function vec2Nan(bits: number): GdMath {
  const buf = new ArrayBuffer(8);
  new Uint32Array(buf)[0] = bits;
  new Uint32Array(buf)[1] = 0x3f800000;
  return new GdMath('Vector2', new Float32Array(buf));
}

const PAYLOAD1 = new Uint8Array(new BigUint64Array([0x7ff8000000000001n]).buffer);

describe('card 2.10 A19: record shift', () => {
  it('A19 deleting label 0 moves its unit and is unverified at /labels/0/extra; deleting label 1, which carries no unit, saves ok', () => {
    const { source } = sourceWithLabelExtra();
    const del0 = readWdMap(source);
    del0.labels.splice(0, 1);
    const r0 = saveMap(del0, source);
    expect(refused(r0)).toMatchObject({ code: 'unverified', at: '/labels/0/extra' });
    expect('bytes' in r0).toBe(false);
    const del1 = readWdMap(source);
    del1.labels.splice(1, 1);
    expect(saveMap(del1, source).ok).toBe(true);
  });
});

describe('card 2.10 A20: NaN payload, float64', () => {
  it('A20 the trace float64 NaN payload survives copies and edits bit for bit, and any payload change is unverified at /trace', () => {
    const root = makeSyntheticRoot();
    const tracePair = root.entries.find((p) => p[0] === 'trace');
    if (tracePair === undefined) throw new Error('no trace entry');
    tracePair[1] = float64NaN(1);
    const source = encodeGcpf(encodeStoreVar(root));

    expect(byteEq(mustOk(saveMap(readWdMap(source), source)), source)).toBe(true);

    const keep = readWdMap(source);
    new LabelEditor(keep).setText(0, 'NAN KEEP');
    const kept = mustOk(saveMap(keep, source));
    expect(indexOfBytes(decodeGcpf(kept).payload, PAYLOAD1)).toBeGreaterThanOrEqual(0);

    const changed = readWdMap(source);
    new LabelEditor(changed).setText(0, 'NAN CHANGE');
    changed.trace = float64NaN(2);
    const rc = saveMap(changed, source);
    expect(refused(rc)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in rc).toBe(false);

    const alone = readWdMap(source);
    alone.trace = float64NaN(2);
    const ra = saveMap(alone, source);
    expect(refused(ra)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in ra).toBe(false);
  });
});

describe('card 2.10 A21: NaN payload, float32', () => {
  it('A21 the trace Vector2 float32 NaN payload survives bit for bit, and any payload change is unverified at /trace', () => {
    const root = makeSyntheticRoot();
    const tracePair = root.entries.find((p) => p[0] === 'trace');
    if (tracePair === undefined) throw new Error('no trace entry');
    tracePair[1] = vec2Nan(0x7fc00001);
    const source = encodeGcpf(encodeStoreVar(root));

    const changed = readWdMap(source);
    new LabelEditor(changed).setText(0, 'NAN32 CHANGE');
    changed.trace = vec2Nan(0x7fc00002);
    const rc = saveMap(changed, source);
    expect(refused(rc)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in rc).toBe(false);

    const alone = readWdMap(source);
    alone.trace = vec2Nan(0x7fc00002);
    const ra = saveMap(alone, source);
    expect(refused(ra)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in ra).toBe(false);
  });
});

describe('card 2.10 A22: zero sign', () => {
  it('A22 a float32 Vec2 component changed from 0 to -0 saves ok, and the re-read field keeps the sign', () => {
    const m0 = newMap();
    m0.waterOffset = { x: 0, y: 10 };
    const source = writeWdMap(m0);
    const edited = readWdMap(source);
    edited.waterOffset.x = -0;
    const out = mustOk(saveMap(edited, source));
    expect(byteEq(out, source)).toBe(false);
    expect(Object.is(readWdMap(out).waterOffset.x, -0)).toBe(true);
  });
});

describe('card 2.10 A23: exceptions', () => {
  it('A23 a trace getter that throws, under an edit to waterLevel, is unverified with no cause, no at and no bytes', () => {
    const { b, map } = sourceOf();
    Object.defineProperty(map, 'trace', {
      get() {
        throw new Error('getter fault');
      },
      enumerable: true,
      configurable: true,
    });
    map.waterLevel = map.waterLevel + 0.25;
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });

  it('A23 a label-text edit with a writer that throws a plain Error is invalid with no cause and no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'PLAIN');
    hooks.writer = () => {
      throw new Error('plain writer failure');
    };
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'invalid' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A24: protected units and one layout', () => {
  const cases: Array<[string, (m: WdMap) => void, string]> = [
    [
      'windroses gains one element',
      (m) => {
        m.windroses = [...(m.windroses as GdValue[]), 1n];
      },
      '/windroses',
    ],
    [
      'boxes gains one element',
      (m) => {
        m.boxes = [...(m.boxes as GdValue[]), 1n];
      },
      '/boxes',
    ],
    [
      'trace changes from null to 1n',
      (m) => {
        m.trace = 1n;
      },
      '/trace',
    ],
    [
      'labelPresets gains one entry',
      (m) => {
        const presets = m.theme.labelPresets as GdDict;
        m.theme.labelPresets = new GdDict([...presets.entries, ['preset_extra', 1n]]);
      },
      '/theme/labelPresets',
    ],
    [
      'colorGrading strength changes from 0.5 to 0.25',
      (m) => {
        const grading = m.theme.colorGrading as GdDict;
        m.theme.colorGrading = new GdDict(
          grading.entries.map(([k, v]): [GdValue, GdValue] => [k, k === 'strength' ? 0.25 : v]),
        );
      },
      '/theme/colorGrading',
    ],
    [
      'the first imageProps pair of mask changes its value',
      (m) => {
        const first = m.mask.imageProps[0]!;
        m.mask.imageProps = [[first[0], 'CHANGED'], ...m.mask.imageProps.slice(1)];
      },
      '/mask/imageProps',
    ],
    [
      'the ImageTexture width changes from 4n to 5n',
      (m) => {
        m.symbols[1]!.texture = new GdObject('ImageTexture', [
          ['width', 5n],
          ['height', 8n],
        ]);
      },
      '/symbols/1/texture',
    ],
  ];
  for (const [name, change, at] of cases) {
    it(`A24 protected unit: ${name}, unverified at ${at}, with no bytes`, () => {
      const { b, map } = sourceOf();
      change(map);
      const r = saveMap(map, b);
      expect(refused(r)).toMatchObject({ code: 'unverified', at });
      expect('bytes' in r).toBe(false);
    });
  }

  it('A24 layout (b): a label layout that gains one element is unverified at /labels/0/layout, with no bytes', () => {
    // The codec's label layout: every known label key (labelTable, wonderdraft-map.ts) plus one index per unknown entry.
    const labelKeys = [
      'position',
      'rotation',
      'text',
      'font',
      'size',
      'color',
      'outline_size',
      'outline_color',
      'glow_size',
      'glow_color',
      'align',
      'curve',
      'extra_spacing_char',
      'z_index',
    ];
    const m0 = sourceWithLabelExtra().map;
    m0.labels[0]!.layout = [...labelKeys, 0];
    const src = writeWdMap(m0);
    const m1 = readWdMap(src);
    m1.labels[0]!.layout = [...labelKeys, 0, 0];
    const r = saveMap(m1, src);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/labels/0/layout' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A25: GdObject property name', () => {
  it('A25 a renamed GdObject property, with its value kept, is unverified at /trace, with no bytes', () => {
    const m0 = newMap();
    m0.trace = new GdObject('Probe', [['alpha', 1n]]);
    const src = writeWdMap(m0);
    const m1 = readWdMap(src);
    m1.trace = new GdObject('Probe', [['beta', 1n]]);
    const r = saveMap(m1, src);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A26: unchanged copy over the source cap', () => {
  it('A26 an unchanged model under a Variant cap below the source payload returns the source bytes, with no encodeStoreVar call', () => {
    const { b } = sourceOf();
    const payloadLen = decodeGcpf(b).payload.length;
    hooks.encodeCalls = 0;
    const r = saveMap(readWdMap(b), b, { maxVariantBytes: payloadLen - 1 });
    expect(byteEq(mustOk(r), b)).toBe(true);
    expect(hooks.encodeCalls).toBe(0);
  });
});

describe('card 2.10 A27: option read at stages (4) and (5)', () => {
  it('A27 a throwing maxVariantBytes getter is invalid at stage (5) for an edit and unverified at stage (4) for an unchanged model, neither with bytes and neither with an encode call', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'OPTION READ');
    const throwing = {} as SaveOptions;
    Object.defineProperty(throwing, 'maxVariantBytes', {
      get() {
        throw new Error('option fault');
      },
      enumerable: true,
    });
    hooks.encodeCalls = 0;
    const r = saveMap(map, b, throwing);
    expect(refused(r)).toMatchObject({ code: 'invalid' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
    expect(hooks.encodeCalls).toBe(0);
    const unchanged = saveMap(readWdMap(b), b, throwing);
    const u = refused(unchanged);
    expect(u.code).toBe('unverified');
    expect(u.cause).toBeUndefined();
    expect(u.at).toBeUndefined();
    expect('bytes' in unchanged).toBe(false);
    expect(hooks.encodeCalls).toBe(0);
  });
});

describe('card 2.10 A28: both fail at stages (5) and (6)', () => {
  it('A28 an edit of the A15 source under a Variant cap below its payload is too-large with no bytes and no encode call', () => {
    const source = int32FormOfTraceSource();
    const m = readWdMap(source);
    new LabelEditor(m).setText(0, 'BOTH FAIL');
    const payloadLen = decodeGcpf(source).payload.length;
    hooks.encodeCalls = 0;
    const r = saveMap(m, source, { maxVariantBytes: payloadLen - 1 });
    expect(refused(r)).toMatchObject({ code: 'too-large' });
    expect('bytes' in r).toBe(false);
    expect(hooks.encodeCalls).toBe(0);
  });
});

describe('card 2.10 A29: validator exception, stage (1)', () => {
  it('A29 a mapWidth getter that throws is invalid at /, with the validator message, no cause and no bytes, with and without a source', () => {
    const { b, map } = sourceOf();
    Object.defineProperty(map, 'mapWidth', {
      get() {
        throw new Error('width fault');
      },
      enumerable: true,
      configurable: true,
    });
    const expectedMessage = validateWdMap(map)[0]?.message;
    for (const source of [undefined, b]) {
      const r = saveMap(map, source);
      expect(refused(r)).toMatchObject({ code: 'invalid', at: '/', message: expectedMessage });
      expect(refused(r).cause).toBeUndefined();
      expect('bytes' in r).toBe(false);
    }
  });
});

describe('card 2.10 A30: exception at stage (6)', () => {
  it('A30 an encodeStoreVar that throws on its first call makes an edit unverified with no cause, no at and no bytes, and never reaches the writer', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'STAGE SIX');
    let writes = 0;
    hooks.writer = (m, real) => {
      writes += 1;
      return real(m);
    };
    hooks.encodeThrowOnce = true;
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
    expect(writes).toBe(0);
  });
});

describe('card 2.10 A31: exception at stage (7)', () => {
  it('A31 a windroses getter that throws, under a label text edit, is unverified with no cause, no at and no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'STAGE SEVEN');
    Object.defineProperty(map, 'windroses', {
      get() {
        throw new Error('windroses fault');
      },
      enumerable: true,
      configurable: true,
    });
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A32: bigint and class in a unit', () => {
  it('A32 a bigint trace changed from 5n to 6n is unverified at /trace, with no bytes', () => {
    const m0 = newMap();
    m0.trace = 5n;
    const src = writeWdMap(m0);
    const m1 = readWdMap(src);
    m1.trace = 6n;
    const r = saveMap(m1, src);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in r).toBe(false);
  });

  it('A32 a GdObject trace of class Probe changed to Probe2 is unverified at /trace, with no bytes', () => {
    const m0 = newMap();
    m0.trace = new GdObject('Probe', []);
    const src = writeWdMap(m0);
    const m1 = readWdMap(src);
    m1.trace = new GdObject('Probe2', []);
    const r = saveMap(m1, src);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/trace' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A33: unknown entries on the root and on a raster', () => {
  it('A33 an edit to a label keeps the root and mask unknown pairs in the output; changing either value is unverified at its path, with no bytes', () => {
    const m0 = newMap();
    m0.extra = [['x_root', 'ROOT_KEEP']];
    m0.mask.extra = [['x_mask', 'MASK_KEEP']];
    const src = writeWdMap(m0);

    const edit = readWdMap(src);
    new LabelEditor(edit).setText(0, 'UNKNOWN OK');
    const payload = decodeGcpf(mustOk(saveMap(edit, src))).payload;
    expect(indexOfBytes(payload, concatBytes(encodeVariant('x_root'), encodeVariant('ROOT_KEEP')))).toBeGreaterThanOrEqual(0);
    expect(indexOfBytes(payload, concatBytes(encodeVariant('x_mask'), encodeVariant('MASK_KEEP')))).toBeGreaterThanOrEqual(0);

    const rootChange = readWdMap(src);
    rootChange.extra = [['x_root', 'ROOT_CHANGED']];
    const rr = saveMap(rootChange, src);
    expect(refused(rr)).toMatchObject({ code: 'unverified', at: '/extra' });
    expect('bytes' in rr).toBe(false);

    const maskChange = readWdMap(src);
    maskChange.mask.extra = [['x_mask', 'MASK_CHANGED']];
    const rm = saveMap(maskChange, src);
    expect(refused(rm)).toMatchObject({ code: 'unverified', at: '/mask/extra' });
    expect('bytes' in rm).toBe(false);
  });
});

describe('card 2.10 A34: known-field move of data', () => {
  it('A34 moving data within imageProps by dataPropIndex saves ok; the re-read equals the edited model and the imageProps unit equals its source', () => {
    const { b, map } = sourceOf();
    expect(map.mask.dataPropIndex).toBe(2);
    map.mask.dataPropIndex = 0;
    const out = mustOk(saveMap(map, b));
    expect(byteEq(out, b)).toBe(false);
    const again = readWdMap(out);
    expect(modelEqual(again, map)).toBe(true);
    expect(keyOf(again.mask.imageProps)).toBe(keyOf(readWdMap(b).mask.imageProps));
  });
});

describe('card 2.10 A35: stop rule and conversion throw', () => {
  it('A35 a version getter that throws is not read by stage (4); stage (8) conversion refuses it as invalid with no cause, no at and no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'STOP RULE');
    Object.defineProperty(map, 'version', {
      get() {
        throw new Error('version fault');
      },
      enumerable: true,
      configurable: true,
    });
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'invalid' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A36: raster data byte', () => {
  it('A36 one changed byte of mask data in the output payload is unverified at /mask/data, with no bytes; stages (4) to (7) do not refuse', () => {
    const { b, map } = sourceOf();
    map.waterLevel = map.waterLevel + 0.5;
    const honest = decodeGcpf(writeWdMap(map)).payload;
    const maskSpan = rootEntrySpans(honest).find((s) => s.key === 'mask');
    if (maskSpan === undefined) throw new Error('no mask entry in the payload');
    const at = indexOfBytes(honest.subarray(maskSpan.start, maskSpan.end), map.mask.data);
    if (at < 0) throw new Error('mask data not found in its entry');
    const changed = honest.slice();
    changed[maskSpan.start + at] = (changed[maskSpan.start + at] ?? 0) ^ 0x01;
    hooks.writer = () => encodeGcpf(changed);
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/mask/data' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A37: stage (3) exception', () => {
  it('A37 a decodeStoreVar that throws on its first call is invalid at source, with no cause and no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'STAGE THREE');
    hooks.decodeThrowOnce = true;
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'invalid', at: 'source' });
    expect(refused(r).cause).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A38: stage (10) exception', () => {
  it('A38 a readWdMap that throws on its only call during verification is unverified with no cause, no at and no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'STAGE TEN');
    hooks.readerThrowOnce = true;
    const r = saveMap(map, b);
    expect(refused(r)).toMatchObject({ code: 'unverified' });
    expect(refused(r).cause).toBeUndefined();
    expect(refused(r).at).toBeUndefined();
    expect('bytes' in r).toBe(false);
  });
});

// ---- S4r RED revision (2026-11-21): caps that are not finite numbers, other types, the null options
// object, and the one-side unit paths of A45. Every case below is specified by detail v39, cases A39 to A46.

const LABEL_KEYS_A45 = [
  'position',
  'rotation',
  'text',
  'font',
  'size',
  'color',
  'outline_size',
  'outline_color',
  'glow_size',
  'glow_color',
  'align',
  'curve',
  'extra_spacing_char',
  'z_index',
];

// D5's message rule: the message names the option and never prints the value it carried.
function expectOptionRefusal(r: SaveVerdict, option: string, value: unknown): void {
  const v = refused(r);
  expect(v.code).toBe('invalid');
  expect(v.cause).toBeUndefined();
  expect(v.at).toBeUndefined();
  expect(v.message).toBeDefined();
  expect(v.message).toContain(option);
  expect(v.message).not.toContain(String(value));
  expect('bytes' in r).toBe(false);
}

describe('card 2.10 A39: a cap that is not a finite number, at stage (4)', () => {
  it('A39 maxBytes NaN, Infinity and -Infinity on an unchanged model are invalid, with no cause, no at, no bytes and no encode call; absent maxBytes returns the source', () => {
    const { b } = sourceOf();
    for (const bad of [NaN, Infinity, -Infinity]) {
      hooks.encodeCalls = 0;
      const r = saveMap(readWdMap(b), b, { maxBytes: bad });
      expectOptionRefusal(r, 'maxBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
    expect(byteEq(mustOk(saveMap(readWdMap(b), b)), b)).toBe(true);
  });
});

describe('card 2.10 A40: a cap that is not a finite number, at stage (5)', () => {
  it('A40 maxVariantBytes NaN, Infinity, -Infinity and null on an edit are invalid, with no cause, no at, no bytes and no encode call', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'CAP AT FIVE');
    for (const bad of [NaN, Infinity, -Infinity, null]) {
      hooks.encodeCalls = 0;
      const r = saveMap(map, b, { maxVariantBytes: bad as unknown as number });
      expectOptionRefusal(r, 'maxVariantBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
  });
});

describe('card 2.10 A41: a value of another type, at stages (4), (5) and (9)', () => {
  it('A41 maxVariantBytes Symbol and "100" on an edit are invalid at stage (5), with no encode call, and maxBytes Symbol, "100" and null are invalid at stage (4) on an unchanged model', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'TYPE AT FIVE');
    for (const bad of [Symbol('cap'), '100']) {
      hooks.encodeCalls = 0;
      let r: SaveVerdict | undefined;
      expect(() => {
        r = saveMap(map, b, { maxVariantBytes: bad as unknown as number });
      }).not.toThrow();
      expectOptionRefusal(r!, 'maxVariantBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
    for (const bad of [Symbol('cap'), '100', null]) {
      hooks.encodeCalls = 0;
      const r = saveMap(readWdMap(b), b, { maxBytes: bad as unknown as number });
      expectOptionRefusal(r, 'maxBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
  });

  it('A41 maxBytes Symbol and "100" on an edit are invalid at stage (9), after the one canonicity encode, and the writer is never called', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'TYPE AT NINE');
    for (const bad of [Symbol('cap'), '100']) {
      let writerCalls = 0;
      hooks.writer = (m, real) => {
        writerCalls += 1;
        return real(m);
      };
      hooks.encodeCalls = 0;
      const r = saveMap(map, b, { maxBytes: bad as unknown as number });
      expectOptionRefusal(r, 'maxBytes', bad);
      expect(hooks.encodeCalls).toBe(1);
      expect(writerCalls).toBe(0);
    }
  });
});

describe('card 2.10 A42: a cap that is not a finite number, at stage (9)', () => {
  it('A42 maxBytes NaN, Infinity, -Infinity and null on an edit are invalid at stage (9), after the one canonicity encode, and the writer is never called', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'CAP AT NINE');
    for (const bad of [NaN, Infinity, -Infinity, null]) {
      let writerCalls = 0;
      hooks.writer = (m, real) => {
        writerCalls += 1;
        return real(m);
      };
      hooks.encodeCalls = 0;
      const r = saveMap(map, b, { maxBytes: bad as unknown as number });
      expectOptionRefusal(r, 'maxBytes', bad);
      expect(hooks.encodeCalls).toBe(1);
      expect(writerCalls).toBe(0);
    }
  });
});

describe('card 2.10 A43: a Variant cap that is not a finite number, on an unchanged model', () => {
  it('A43 maxVariantBytes NaN, Infinity, -Infinity, null, "100" and Symbol on an unchanged model are invalid at stage (4), with no bytes and no encode call; absent maxVariantBytes returns the source', () => {
    const { b } = sourceOf();
    for (const bad of [NaN, Infinity, -Infinity, null, '100', Symbol('cap')]) {
      hooks.encodeCalls = 0;
      const r = saveMap(readWdMap(b), b, { maxVariantBytes: bad as unknown as number });
      expectOptionRefusal(r, 'maxVariantBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
    expect(byteEq(mustOk(saveMap(readWdMap(b), b)), b)).toBe(true);
  });
});

describe('card 2.10 A44: a finite negative or fractional cap', () => {
  it('A44 the four unchanged sub-cases are invalid at stage (4) with no encode call', () => {
    const { b } = sourceOf();
    for (const [option, bad] of [
      ['maxBytes', -1],
      ['maxBytes', 1.5],
      ['maxVariantBytes', -1],
      ['maxVariantBytes', 1.5],
    ] as Array<[string, number]>) {
      hooks.encodeCalls = 0;
      const opts = option === 'maxBytes' ? { maxBytes: bad } : { maxVariantBytes: bad };
      const r = saveMap(readWdMap(b), b, opts);
      expectOptionRefusal(r, option, bad);
      expect(hooks.encodeCalls).toBe(0);
    }
  });

  it('A44 the two maxVariantBytes edit sub-cases are invalid at stage (5), before any re-encoding', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'NEGATIVE VARIANT');
    for (const bad of [-1, 1.5]) {
      hooks.encodeCalls = 0;
      const r = saveMap(map, b, { maxVariantBytes: bad });
      expectOptionRefusal(r, 'maxVariantBytes', bad);
      expect(hooks.encodeCalls).toBe(0);
    }
  });

  it('A44 the two maxBytes edit sub-cases are invalid at stage (9), after the one canonicity encode, and the writer is never called', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'NEGATIVE BYTES');
    for (const bad of [-1, 1.5]) {
      let writerCalls = 0;
      hooks.writer = (m, real) => {
        writerCalls += 1;
        return real(m);
      };
      hooks.encodeCalls = 0;
      const r = saveMap(map, b, { maxBytes: bad });
      expectOptionRefusal(r, 'maxBytes', bad);
      expect(hooks.encodeCalls).toBe(1);
      expect(writerCalls).toBe(0);
    }
  });
});

describe('card 2.10 A45: a plain record inserted or deleted before a unit-carrying record', () => {
  it('A45 (a) inserting a plain label at index 0 is unverified at /labels/0/extra, the first moved unit path, with no bytes', () => {
    const { map, source } = sourceWithLabelExtra();
    const plain = { ...(map.labels[1] as unknown as Record<string, unknown>) };
    delete plain['extra'];
    delete plain['layout'];
    map.labels.splice(0, 0, plain as unknown as (typeof map.labels)[number]);
    const r = saveMap(map, source);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/labels/0/extra' });
    expect('bytes' in r).toBe(false);
  });

  it('A45 (b) deleting the plain label before a unit-carrying record is unverified at /labels/0/extra, the first of its one-side paths in D10 order, with no bytes', () => {
    const root = makeSyntheticRoot();
    const labelsPair = root.entries.find((p) => p[0] === 'labels');
    if (labelsPair === undefined) throw new Error('no labels entry');
    const labels = labelsPair[1] as GdValue[];
    const second = labels[1];
    if (!(second instanceof GdDict)) throw new Error('label 1 is not a dict');
    second.entries.push(['x_note', 'KEEP']);
    const seeded = encodeGcpf(encodeStoreVar(root));
    const m0 = readWdMap(seeded);
    m0.labels[1]!.layout = [...LABEL_KEYS_A45, 0];
    const src = writeWdMap(m0);
    const m1 = readWdMap(src);
    m1.labels.splice(0, 1);
    const r = saveMap(m1, src);
    expect(refused(r)).toMatchObject({ code: 'unverified', at: '/labels/0/extra' });
    expect('bytes' in r).toBe(false);
  });
});

describe('card 2.10 A46: a non-object options argument, null', () => {
  it('A46 options null is invalid at stage (5) for an edit and unverified at stage (4) for an unchanged model, with no bytes', () => {
    const { b, map } = sourceOf();
    new LabelEditor(map).setText(0, 'NULL OPTIONS');
    const r = saveMap(map, b, null as unknown as SaveOptions);
    const v = refused(r);
    expect(v.code).toBe('invalid');
    expect(v.cause).toBeUndefined();
    expect(v.at).toBeUndefined();
    expect('bytes' in r).toBe(false);
    const r2 = saveMap(readWdMap(b), b, null as unknown as SaveOptions);
    expect(refused(r2).code).toBe('unverified');
    expect('bytes' in r2).toBe(false);
  });
});

describe('save comparison allocation contract', () => {
  it('enumerates each compared root only once while preserving unchanged bytes', () => {
    const {b, map} = sourceOf();
    let enumerations = 0;
    const wrapped = new Proxy(map, {ownKeys(target) { enumerations++; return Reflect.ownKeys(target); }});
    expect(mustOk(saveMap(wrapped, b))).toEqual(b);
    expect(enumerations).toBe(1);
  });
});
