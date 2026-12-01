// Card 2.10: native save, core only. Validates the map and returns a copy of the source for an
// unchanged model. For an edit it needs a canonical source and unchanged protected units, then
// encodes, re-reads the output and requires it to equal the input. No filesystem access.
import { decodeGcpf, readGcpfHeader } from '../formats/gcpf.ts';
import {
  GdDict,
  GdMath,
  GdNodePath,
  GdObject,
  GdPool,
  decodeStoreVar,
  encodeStoreVar,
  variantSize,
} from '../formats/godot-var.ts';
import type { GdValue } from '../formats/godot-var.ts';
import { wdMapFromGd, wdMapToGd } from '../formats/wonderdraft-map.ts';
import type { WdMap } from '../formats/wonderdraft-map.ts';
import { readWdMap, validateWdMap, writeWdMap } from '../formats/wonderdraft-map-file.ts';
import type { WdIssue } from '../formats/wonderdraft-map-file.ts';

export type SaveCode = 'invalid' | 'too-large' | 'unverified';

export interface SaveOptions {
  readonly maxVariantBytes?: number;
  readonly maxBytes?: number;
}

export type SaveVerdict =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly code: SaveCode;
      readonly at?: string;
      readonly message?: string;
      readonly cause?: string;
    };

export const SAVE_LIMITS: { readonly maxVariantBytes: number; readonly maxBytes: number } = Object.freeze({
  maxVariantBytes: 2 ** 29,
  maxBytes: 2 ** 28,
});

type Seg = string | number;

interface Unit {
  readonly segs: Seg[];
  readonly value: unknown;
}

const probe = new DataView(new ArrayBuffer(8));

// A refusal never carries a bytes key; optional fields appear only when known.
function refuse(code: SaveCode, at?: string, message?: string, cause?: string): SaveVerdict {
  const verdict: { ok: false; code: SaveCode; at?: string; message?: string; cause?: string } = { ok: false, code };
  if (at !== undefined) verdict.at = at;
  if (message !== undefined) verdict.message = message;
  if (cause !== undefined) verdict.cause = cause;
  return verdict;
}

// A string property of a caught value; a throwing getter is absorbed.
function stringField(e: unknown, key: string): string | undefined {
  try {
    if (typeof e !== 'object' || e === null) return undefined;
    const value = (e as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

// A caught exception at a stage: the stage code, plus the error's own code and path when present.
function thrown(code: SaveCode, e: unknown): SaveVerdict {
  return refuse(code, stringField(e, 'path'), undefined, stringField(e, 'code'));
}

type CapRead = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string };

// D5: a cap in effect must be a finite, non-negative integer; anything else refuses as invalid, and
// the message names the option without printing the value it carried. Reading a null options object
// or a throwing getter propagates, and each caller's catch maps that to its own stage's code.
function readCap(
  options: SaveOptions | undefined,
  name: 'maxBytes' | 'maxVariantBytes',
  fallback: number,
): CapRead {
  const raw = options === undefined ? undefined : (options as unknown as Record<string, unknown>)[name];
  if (raw === undefined) return { ok: true, value: fallback };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) {
    return { ok: false, message: `${name} must be a finite non-negative integer` };
  }
  return { ok: true, value: raw };
}

// Numbers compare by their 64-bit pattern: 0 and -0 differ, and NaN payloads count.
function sameNumber(a: number, b: number): boolean {
  probe.setFloat64(0, a);
  const hi = probe.getUint32(0);
  const lo = probe.getUint32(4);
  probe.setFloat64(0, b);
  return probe.getUint32(0) === hi && probe.getUint32(4) === lo;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function viewBytes(view: ArrayBufferView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

// The container footer is the ASCII tag 'GCPF' at the given offset.
function hasFooter(file: Uint8Array, at: number): boolean {
  return file[at] === 71 && file[at + 1] === 67 && file[at + 2] === 80 && file[at + 3] === 70;
}

// D10 path: '/' for the root, then one '/' segment per step, escaped.
function pathOf(segs: readonly Seg[]): string {
  if (segs.length === 0) return '/';
  let out = '';
  for (const seg of segs) out += `/${String(seg).replace(/~/g, '~0').replace(/\//g, '~1')}`;
  return out;
}

// First difference in D10 order, or undefined when the values are equal under D4. Inside a class
// payload (inClass) nothing is pushed and a difference returns a marker, so the enclosing instance
// reports its own path.
function firstDiff(a: unknown, b: unknown, segs: Seg[], inClass: boolean): string | undefined {
  const fail = (key?: Seg): string => {
    if (inClass) return '';
    return pathOf(key === undefined ? segs : [...segs, key]);
  };
  const step = (x: unknown, y: unknown, key: Seg): string | undefined => {
    if (inClass) return firstDiff(x, y, segs, true);
    segs.push(key);
    const d = firstDiff(x, y, segs, false);
    segs.pop();
    return d;
  };
  const same = (x: unknown, y: unknown): boolean => firstDiff(x, y, segs, true) === undefined;

  const ta = typeof a;
  if (ta !== typeof b) return fail();
  if (a === null || b === null) return a === b ? undefined : fail();
  if (ta === 'number') return sameNumber(a as number, b as number) ? undefined : fail();
  if (ta !== 'object') return Object.is(a, b) ? undefined : fail();

  const oa = a as object;
  const ob = b as object;
  if (Array.isArray(oa) || Array.isArray(ob)) {
    if (!Array.isArray(oa) || !Array.isArray(ob) || oa.length !== ob.length) return fail();
    for (let i = 0; i < oa.length; i++) {
      const d = step(oa[i], ob[i], i);
      if (d !== undefined) return d;
    }
    return undefined;
  }
  if (ArrayBuffer.isView(oa) || ArrayBuffer.isView(ob)) {
    if (!ArrayBuffer.isView(oa) || !ArrayBuffer.isView(ob)) return fail();
    // Same kind (same prototype) and same byte length, which fixes the element count.
    if (Object.getPrototypeOf(oa) !== Object.getPrototypeOf(ob) || oa.byteLength !== ob.byteLength) return fail();
    return sameBytes(viewBytes(oa), viewBytes(ob)) ? undefined : fail();
  }
  if (oa instanceof GdDict || ob instanceof GdDict) {
    if (!(oa instanceof GdDict && ob instanceof GdDict)) return fail();
    if (oa.shared !== ob.shared || oa.entries.length !== ob.entries.length) return fail();
    for (let i = 0; i < oa.entries.length; i++) {
      const ea = oa.entries[i];
      const eb = ob.entries[i];
      if (ea === undefined || eb === undefined || !same(ea[0], eb[0]) || !same(ea[1], eb[1])) return fail();
    }
    return undefined;
  }
  if (oa instanceof GdObject || ob instanceof GdObject) {
    if (!(oa instanceof GdObject && ob instanceof GdObject)) return fail();
    if (oa.cls !== ob.cls || oa.props.length !== ob.props.length) return fail();
    for (let i = 0; i < oa.props.length; i++) {
      const pa = oa.props[i];
      const pb = ob.props[i];
      if (pa === undefined || pb === undefined || pa[0] !== pb[0] || !same(pa[1], pb[1])) return fail();
    }
    return undefined;
  }
  if (oa instanceof GdMath || ob instanceof GdMath) {
    if (!(oa instanceof GdMath && ob instanceof GdMath)) return fail();
    return oa.kind === ob.kind && same(oa.v, ob.v) ? undefined : fail();
  }
  if (oa instanceof GdNodePath || ob instanceof GdNodePath) {
    if (!(oa instanceof GdNodePath && ob instanceof GdNodePath)) return fail();
    const equal = same(oa.names, ob.names) && same(oa.subnames, ob.subnames) && same(oa.flags, ob.flags);
    return equal ? undefined : fail();
  }
  if (oa instanceof GdPool || ob instanceof GdPool) {
    if (!(oa instanceof GdPool && ob instanceof GdPool)) return fail();
    return oa.kind === ob.kind && same(oa.data, ob.data) ? undefined : fail();
  }
  // Plain objects: own enumerable keys in UTF-16 order, so insertion order does not matter.
  const ra = oa as Record<string, unknown>;
  const rb = ob as Record<string, unknown>;
  // Compare sorted key lists in lockstep. The first unmatched key is
  // the same UTF-16-minimum key the old union/Set traversal reported.
  const ka = Object.keys(ra).sort();
  const kb = Object.keys(rb).sort();
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const aKey = ka[i], bKey = kb[i];
    if (aKey === undefined) return fail(bKey);
    if (bKey === undefined) return fail(aKey);
    if (aKey !== bKey) return fail(aKey < bKey ? aKey : bKey);
    const d = step(ra[aKey], rb[aKey], aKey);
    if (d !== undefined) return d;
  }
  return undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Segment order is the D10 order: keys by UTF-16 code units, indices ascending.
function cmpSegs(p: readonly Seg[], q: readonly Seg[]): number {
  const n = Math.min(p.length, q.length);
  for (let k = 0; k < n; k++) {
    const x = p[k];
    const y = q[k];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'string' && typeof y === 'string') return x < y ? -1 : 1;
    return typeof x === 'number' ? -1 : 1;
  }
  return p.length - q.length;
}

// Protected units (D6): the fixed GdValue fields, a symbol's ImageTexture object, and the extra and
// layout of every record that carries them. The fixed fields are listed even when undefined.
function unitsOf(map: WdMap): Unit[] {
  const out: Unit[] = [];
  const add = (segs: Seg[], value: unknown): void => {
    out.push({ segs, value });
  };
  const meta = (segs: Seg[], rec: unknown): void => {
    if (!isRecord(rec)) return;
    if (rec['extra'] !== undefined) add([...segs, 'extra'], rec['extra']);
    if (rec['layout'] !== undefined) add([...segs, 'layout'], rec['layout']);
  };
  const root = map as unknown as Record<string, unknown>;
  add(['boxes'], root['boxes']);
  add(['trace'], root['trace']);
  add(['windroses'], root['windroses']);
  meta([], root);
  const theme = root['theme'];
  if (isRecord(theme)) {
    add(['theme', 'colorGrading'], theme['colorGrading']);
    add(['theme', 'labelPresets'], theme['labelPresets']);
    meta(['theme'], theme);
  }
  for (const name of ['layers', 'frame', 'grid', 'scale']) meta([name], root[name]);
  for (const name of ['mask', 'ground', 'waterTint']) {
    const raster = root[name];
    if (!isRecord(raster)) continue;
    add([name, 'imageProps'], raster['imageProps']);
    meta([name], raster);
  }
  const paths = root['paths'];
  if (Array.isArray(paths)) for (let i = 0; i < paths.length; i++) meta(['paths', i], paths[i]);
  const territories = root['territories'];
  if (isRecord(territories)) {
    meta(['territories'], territories);
    const list = territories['territories'];
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) meta(['territories', 'territories', i], list[i]);
    }
  }
  const symbols = root['symbols'];
  if (Array.isArray(symbols)) {
    for (let i = 0; i < symbols.length; i++) {
      const symbol = symbols[i];
      meta(['symbols', i], symbol);
      if (!isRecord(symbol)) continue;
      const texture = symbol['texture'];
      if (texture instanceof GdObject && texture.cls === 'ImageTexture') add(['symbols', i, 'texture'], texture);
    }
  }
  const labels = root['labels'];
  if (Array.isArray(labels)) for (let i = 0; i < labels.length; i++) meta(['labels', i], labels[i]);
  return out;
}

// The first unit, in D10 order, that differs or sits on one side only; undefined when all match.
function unitMismatch(input: WdMap, source: WdMap): string | undefined {
  const a = unitsOf(input).sort((x, y) => cmpSegs(x.segs, y.segs));
  const b = unitsOf(source).sort((x, y) => cmpSegs(x.segs, y.segs));
  let i = 0;
  let j = 0;
  for (;;) {
    const x = a[i];
    const y = b[j];
    if (x === undefined) return y === undefined ? undefined : pathOf(y.segs);
    if (y === undefined) return pathOf(x.segs);
    const order = cmpSegs(x.segs, y.segs);
    if (order < 0) return pathOf(x.segs);
    if (order > 0) return pathOf(y.segs);
    if (firstDiff(x.value, y.value, [...x.segs], false) !== undefined) return pathOf(x.segs);
    i += 1;
    j += 1;
  }
}

function run(map: WdMap, source: Uint8Array | undefined, options: SaveOptions | undefined): SaveVerdict {
  // Stage 1: the validator's first issue refuses.
  let issues: WdIssue[];
  try {
    issues = validateWdMap(map);
  } catch (e) {
    return thrown('invalid', e);
  }
  const first = issues[0];
  if (first !== undefined) return refuse('invalid', first.path, first.message);

  // Stage 2: without source bytes, nothing shows that unknown data survives an edit.
  if (source === undefined) {
    return refuse('unverified', '/', 'no source bytes; preservation of unknown data cannot be shown');
  }

  // Stage 3: read the source as readWdMap does, without calling readWdMap, so that the
  // verification read at stage 10 is the only call.
  let payload: Uint8Array;
  let root: GdValue;
  let src: WdMap;
  try {
    const end = readGcpfHeader(source).dataEnd;
    if (source.length - end !== 4 || !hasFooter(source, end)) return refuse('invalid', 'source', undefined, 'FORMAT');
    payload = decodeGcpf(source).payload;
    root = decodeStoreVar(payload);
    src = wdMapFromGd(root);
  } catch (e) {
    return refuse('invalid', 'source', undefined, stringField(e, 'code'));
  }

  // Stage 4: an unchanged model returns a copy of the validated source. Both caps are read and
  // validated here, so a malformed or throwing option refuses before any further work.
  try {
    if (firstDiff(map, src, [], false) === undefined) {
      const capBytes = readCap(options, 'maxBytes', SAVE_LIMITS.maxBytes);
      if (!capBytes.ok) return refuse('invalid', undefined, capBytes.message);
      const capVariant = readCap(options, 'maxVariantBytes', SAVE_LIMITS.maxVariantBytes);
      if (!capVariant.ok) return refuse('invalid', undefined, capVariant.message);
      if (source.length > capBytes.value) {
        return refuse('too-large', undefined, 'unchanged source exceeds maxBytes');
      }
      return { ok: true, bytes: new Uint8Array(source) };
    }
  } catch (e) {
    return thrown('unverified', e);
  }

  // Stage 5: edits only; the source payload is measured before any re-encoding.
  let maxVariant: number;
  try {
    const cap = readCap(options, 'maxVariantBytes', SAVE_LIMITS.maxVariantBytes);
    if (!cap.ok) return refuse('invalid', undefined, cap.message);
    maxVariant = cap.value;
  } catch (e) {
    return thrown('invalid', e);
  }
  if (payload.length > maxVariant) return refuse('too-large', undefined, 'source payload exceeds maxVariantBytes');

  // Stage 6: the source payload must re-encode to itself under this codec.
  try {
    const canonical = variantSize(root) + 4 === payload.length && sameBytes(encodeStoreVar(root), payload);
    if (!canonical) return refuse('unverified', '/', 'source payload is not canonical under this codec');
  } catch (e) {
    return thrown('unverified', e);
  }

  // Stage 7: every protected unit must equal its source unit.
  try {
    const unit = unitMismatch(map, src);
    if (unit !== undefined) return refuse('unverified', unit, 'a protected unit changed or sits on one side only');
  } catch (e) {
    return thrown('unverified', e);
  }

  // Stage 8: preflight the converted Variant before the writer allocates the output. The option is
  // read again here, as D2 stage (8) gives: a value that is not a finite non-negative integer refuses
  // invalid before the comparison, and a throwing read maps to invalid (D8).
  try {
    const cap = readCap(options, 'maxVariantBytes', SAVE_LIMITS.maxVariantBytes);
    if (!cap.ok) return refuse('invalid', undefined, cap.message);
    if (variantSize(wdMapToGd(map)) + 4 > cap.value) {
      return refuse('too-large', undefined, 'converted Variant exceeds maxVariantBytes');
    }
  } catch (e) {
    return thrown('invalid', e);
  }

  // Stage 9: the output cap is read and validated before the writer allocates, then the writer
  // encodes and its result is measured.
  let maxOut: number;
  try {
    const cap = readCap(options, 'maxBytes', SAVE_LIMITS.maxBytes);
    if (!cap.ok) return refuse('invalid', undefined, cap.message);
    maxOut = cap.value;
  } catch (e) {
    return thrown('invalid', e);
  }
  let out: Uint8Array;
  try {
    out = writeWdMap(map);
  } catch (e) {
    return thrown('invalid', e);
  }
  if (out.length > maxOut) {
    return refuse('too-large', undefined, 'encoded output exceeds maxBytes');
  }

  // Stage 10: the output must re-read to the input model.
  try {
    const diff = firstDiff(map, readWdMap(out), [], false);
    if (diff !== undefined) return refuse('unverified', diff, 're-read model differs from the input');
  } catch (e) {
    return thrown('unverified', e);
  }
  return { ok: true, bytes: out };
}

export function saveMap(map: WdMap, source?: Uint8Array, options?: SaveOptions): SaveVerdict {
  try {
    return run(map, source, options);
  } catch {
    return refuse('unverified');
  }
}
