// Card 2.8, detail v1.3 (D1 to D13): the region tool, core only. Core code: no DOM and no Node APIs.
// The operations, checks, refusals and history are the path tool's (card 2.7), applied to one region's
// outline text in map.territories.territories. The private helpers are copied, not imported: path-edit.ts
// does not export them and this card may not change it (detail section 9, duplicated logic).
import { CommandBus } from './bus.ts';
import type { Command, Verdict } from './command.ts';
import { formatPoints, parsePoints, POINTS_LIMITS, WdPointsError } from '../formats/wonderdraft-points.ts';
import type { WdMap, WdTerritory } from '../formats/wonderdraft-map.ts';
import { spliceInsert, spliceMove, spliceRemove } from './points-splice.ts';
import type { PathCode, PathVerdict } from './path-edit.ts';

export type RegionCode = PathCode;

export type RegionVerdict<T> = PathVerdict<T>;

// D3 (R1, the owner's choice): the region tool's own history, with the path tool's budget.
export const REGION_HISTORY = { maxSteps: 2 ** 8, maxBytes: 2 ** 27 } as const;

const OK: RegionVerdict<void> = { ok: true, value: undefined };

function fail(code: RegionCode): RegionVerdict<void> {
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

// The stored text is ASCII and parses. Undefined when it does not (format).
function readStored(text: string): Float32Array | undefined {
  if (!isAscii(text)) return undefined;
  try {
    return parsePoints(text);
  } catch (error) {
    if (error instanceof WdPointsError) return undefined;
    throw error;
  }
}

// The pair has a formatPoints form.
function hasForm(x: number, y: number): boolean {
  try {
    formatPoints(Float32Array.of(x, y));
    return true;
  } catch (error) {
    if (error instanceof WdPointsError) return false;
    throw error;
  }
}

// D10: the spliced text parses and equals the expected values element by element under ===.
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

// D3: a text command declares the text before plus the text after, and sets the record's text.
// A module function, not a method: the declared surface in section 5 is the class's whole surface.
function commitText(bus: CommandBus, label: string, record: WdTerritory, before: string, after: string): void {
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
  bus.execute(command);
}

export class RegionEditor {
  private readonly map: WdMap;
  private readonly bus: CommandBus;

  constructor(map: WdMap, options: { maxSteps: number; maxBytes: number } = REGION_HISTORY) {
    this.map = map;
    this.bus = new CommandBus(options);
  }

  // The stored values of one region's outline; undefined for a bad index or a stored text that does not parse.
  pointValues(region: number): Float32Array | undefined {
    if (!isIndex(region, this.map.territories.territories.length)) return undefined;
    return readStored(this.map.territories.territories[region].points);
  }

  movePoint(region: number, k: number, x: number, y: number): RegionVerdict<void> {
    if (!isIndex(region, this.map.territories.territories.length)) return fail('index');
    const record = this.map.territories.territories[region];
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
    commitText(this.bus, 'move point', record, before, after);
    return OK;
  }

  insertPoint(region: number, k: number, x: number, y: number): RegionVerdict<void> {
    if (!isIndex(region, this.map.territories.territories.length)) return fail('index');
    const record = this.map.territories.territories[region];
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
    commitText(this.bus, 'insert point', record, before, after);
    return OK;
  }

  removePoint(region: number, k: number): RegionVerdict<void> {
    if (!isIndex(region, this.map.territories.territories.length)) return fail('index');
    const record = this.map.territories.territories[region];
    const values = readStored(record.points);
    if (values === undefined) return fail('format');
    const n = values.length / 2;
    if (!isIndex(k, n)) return fail('index');
    // D8: a removal may leave two points at least.
    if (n < 3) return fail('min-points');
    const before = record.points;
    const after = spliceRemove(before, k);
    if (before.length + after.length > this.bus.maxBytes) return fail('too-large');
    const expected = new Float32Array(values.length - 2);
    expected.set(values.subarray(0, 2 * k), 0);
    expected.set(values.subarray(2 * k + 2), 2 * k);
    if (!agrees(after, expected)) return fail('format');
    commitText(this.bus, 'remove point', record, before, after);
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
}
