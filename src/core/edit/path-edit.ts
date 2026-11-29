// Card 2.7, detail v3.21 (D1 to D12): the path tool, core only. Core code: no DOM and no Node APIs.
import { CommandBus } from './bus.ts';
import type { Command, Verdict } from './command.ts';
import { formatPoints, parsePoints, POINTS_LIMITS, WdPointsError } from '../formats/wonderdraft-points.ts';
import type { WdMap, WdPath } from '../formats/wonderdraft-map.ts';
import { spliceInsert, spliceMove, spliceRemove } from './points-splice.ts';

export type PathCode = 'index' | 'value' | 'format' | 'limit' | 'min-points' | 'noop' | 'too-large';

export type PathVerdict<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: PathCode };

// S0 item 6 (owner, 2026-11-06): 2^8 steps and 2^27 bytes.
export const PATH_HISTORY = { maxSteps: 2 ** 8, maxBytes: 2 ** 27 } as const;

const OK: PathVerdict<void> = { ok: true, value: undefined };

function fail(code: PathCode): PathVerdict<void> {
  return { ok: false, code };
}

function isIndex(v: number, n: number): boolean {
  return Number.isInteger(v) && v >= 0 && v < n;
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

// D5 step 2: the stored text is ASCII and parses. Undefined when it does not (format).
function readStored(text: string): Float32Array | undefined {
  if (!isAscii(text)) return undefined;
  try {
    return parsePoints(text);
  } catch (error) {
    if (error instanceof WdPointsError) return undefined;
    throw error;
  }
}

// D5 step 5: the pair has a formatPoints form.
function hasForm(x: number, y: number): boolean {
  try {
    formatPoints(Float32Array.of(x, y));
    return true;
  } catch (error) {
    if (error instanceof WdPointsError) return false;
    throw error;
  }
}

// D7: the spliced text parses and equals the expected values element by element under ===.
function agrees(text: string, expected: Float32Array): boolean {
  let parsed: Float32Array;
  try {
    parsed = parsePoints(text);
  } catch (error) {
    if (error instanceof WdPointsError) return false;
    throw error;
  }
  if (parsed.length !== expected.length) return false;
  for (let i = 0; i < parsed.length; i += 1) {
    if (parsed[i] !== expected[i]) return false;
  }
  return true;
}

export class PathEditor {
  private readonly map: WdMap;
  private readonly bus: CommandBus;

  constructor(map: WdMap, options: { maxSteps: number; maxBytes: number } = PATH_HISTORY) {
    this.map = map;
    this.bus = new CommandBus(options);
  }

  // The stored values of a path; undefined for a bad index or a stored text that does not parse.
  pointValues(path: number): Float32Array | undefined {
    if (!isIndex(path, this.map.paths.length)) return undefined;
    return readStored(this.map.paths[path].points);
  }

  movePoint(path: number, k: number, x: number, y: number): PathVerdict<void> {
    if (!isIndex(path, this.map.paths.length)) return fail('index');
    const record = this.map.paths[path];
    const values = readStored(record.points);
    if (values === undefined) return fail('format');
    if (!isIndex(k, values.length / 2)) return fail('index');
    if (!Number.isFinite(x) || !Number.isFinite(y)) return fail('value');
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    if (!Number.isFinite(fx) || !Number.isFinite(fy) || !hasForm(fx, fy)) return fail('format');
    if (values[2 * k] === fx && values[2 * k + 1] === fy) return fail('noop');
    const before = record.points;
    const after = spliceMove(before, k, fx, fy);
    if (after.length > POINTS_LIMITS.maxTextLength) return fail('limit');
    if (before.length + after.length > this.bus.maxBytes) return fail('too-large');
    const expected = Float32Array.from(values);
    expected[2 * k] = fx;
    expected[2 * k + 1] = fy;
    if (!agrees(after, expected)) return fail('format');
    this.commit('move point', record, before, after);
    return OK;
  }

  insertPoint(path: number, k: number, x: number, y: number): PathVerdict<void> {
    if (!isIndex(path, this.map.paths.length)) return fail('index');
    const record = this.map.paths[path];
    const values = readStored(record.points);
    if (values === undefined) return fail('format');
    const n = values.length / 2;
    if (!(Number.isInteger(k) && k >= 0 && k <= n)) return fail('index');
    if (!Number.isFinite(x) || !Number.isFinite(y)) return fail('value');
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    if (!Number.isFinite(fx) || !Number.isFinite(fy) || !hasForm(fx, fy)) return fail('format');
    const before = record.points;
    const after = spliceInsert(before, k, fx, fy);
    if (after.length > POINTS_LIMITS.maxTextLength || n + 1 > POINTS_LIMITS.maxPoints) return fail('limit');
    if (before.length + after.length > this.bus.maxBytes) return fail('too-large');
    const expected = new Float32Array(values.length + 2);
    expected.set(values.subarray(0, 2 * k), 0);
    expected.set([fx, fy], 2 * k);
    expected.set(values.subarray(2 * k), 2 * k + 2);
    if (!agrees(after, expected)) return fail('format');
    this.commit('insert point', record, before, after);
    return OK;
  }

  removePoint(path: number, k: number): PathVerdict<void> {
    if (!isIndex(path, this.map.paths.length)) return fail('index');
    const record = this.map.paths[path];
    const values = readStored(record.points);
    if (values === undefined) return fail('format');
    const n = values.length / 2;
    if (!isIndex(k, n)) return fail('index');
    // D10: a removal may leave two points at least.
    if (n < 3) return fail('min-points');
    const before = record.points;
    const after = spliceRemove(before, k);
    if (before.length + after.length > this.bus.maxBytes) return fail('too-large');
    const expected = new Float32Array(values.length - 2);
    expected.set(values.subarray(0, 2 * k), 0);
    expected.set(values.subarray(2 * k + 2), 2 * k);
    if (!agrees(after, expected)) return fail('format');
    this.commit('remove point', record, before, after);
    return OK;
  }

  // D11: holds the record and its index. Apply and revert check the array before they change it.
  deletePath(path: number): PathVerdict<void> {
    if (!isIndex(path, this.map.paths.length)) return fail('index');
    const record = this.map.paths[path];
    if (readStored(record.points) === undefined) return fail('format');
    // A delete declares the length before, and nothing after (D2).
    const bytes = record.points.length;
    if (bytes > this.bus.maxBytes) return fail('too-large');
    const map = this.map;
    const command: Command = {
      label: 'delete path',
      bytes,
      apply: () => {
        if (map.paths[path] !== record) throw new Error('delete: the record is not at its index');
        map.paths.splice(path, 1);
      },
      revert: () => {
        if (map.paths.includes(record)) return;
        map.paths.splice(Math.min(path, map.paths.length), 0, record);
      },
    };
    this.bus.execute(command);
    return OK;
  }

  undo(): Verdict<void> {
    return this.bus.undo();
  }

  redo(): Verdict<void> {
    return this.bus.redo();
  }

  canUndo(): boolean {
    return this.bus.canUndo();
  }

  canRedo(): boolean {
    return this.bus.canRedo();
  }

  stats(): { steps: number; bytes: number } {
    return this.bus.stats();
  }

  // D2 and D3: a text command declares the text before plus the text after, and sets the record's text.
  private commit(label: string, record: WdPath, before: string, after: string): void {
    const command: Command = {
      label,
      bytes: before.length + after.length,
      apply: () => {
        record.points = after;
      },
      revert: () => {
        record.points = before;
      },
    };
    this.bus.execute(command);
  }
}
