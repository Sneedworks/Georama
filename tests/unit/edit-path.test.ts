// Card 2.7, detail v3.21 (on master at 88eda3a; tree c2900f1): acceptance tests A1 to A16 for the path tool.
// RED stage: this file imports two modules that do not exist yet (points-splice.ts and path-edit.ts), so every
// test fails at collection. Nothing else should fail. Synthetic fixtures only; no map-derived figures.
import { describe, expect, it } from 'vitest';
import { CommandBus } from '../../src/core/edit/bus.ts';
import type { Command, Verdict } from '../../src/core/edit/command.ts';
import { EditLayerStack } from '../../src/core/edit/layers.ts';
import type { LayerVerdict } from '../../src/core/edit/layers.ts';
import { itemSpans, pointsTextOfOne, spliceInsert, spliceMove, spliceRemove } from '../../src/core/edit/points-splice.ts';
import { PATH_HISTORY, PathEditor } from '../../src/core/edit/path-edit.ts';
import type { PathVerdict } from '../../src/core/edit/path-edit.ts';
import { wdMapFromGd } from '../../src/core/formats/wonderdraft-map.ts';
import type { WdMap, WdPath } from '../../src/core/formats/wonderdraft-map.ts';
import { readWdMap, writeWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { WdPointsError, parsePoints } from '../../src/core/formats/wonderdraft-points.ts';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';

type AnyVerdict<T> = PathVerdict<T> | Verdict<T> | LayerVerdict<T>;

// The value of an ok verdict; throws with the code otherwise.
function must<T>(v: AnyVerdict<T>): T {
  if (!v.ok) throw new Error(`verdict ${v.code}`);
  return v.value;
}

// 'ok', or the failure code.
function codeOf<T>(v: AnyVerdict<T>): string {
  return v.ok ? 'ok' : v.code;
}

// The values of a path as numbers; throws if the path has none.
function valuesOf(editor: PathEditor, path: number): number[] {
  const values = editor.pointValues(path);
  if (values === undefined) throw new Error(`no values for path ${path}`);
  return Array.from(values);
}

// Element-wise Object.is, so -0 and +0 differ. Strings compare with ===.
function same(a: Float32Array | string | undefined, b: Float32Array | string): boolean {
  if (a === undefined) return false;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

// Mulberry32: a small seeded generator, so each seed gives the same sequence on every run.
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

const p2 = '[ Vector2( 1, 2 ), Vector2( 3, 4 ) ]';
const p3 = '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 5, 6 ) ]';
const p5 = '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 5, 6 ), Vector2( 7, 8 ), Vector2( 9, 10 ) ]';
const NBSP = '\u00a0';

function newMap(): WdMap {
  return wdMapFromGd(makeSyntheticRoot());
}

// Replaces the map's paths with records built from the synthetic path, one per points text.
function withPaths(map: WdMap, texts: readonly string[]): void {
  map.paths = texts.map((points): WdPath => ({ ...map.paths[0], points }));
}

function snapshotOf(map: WdMap): string {
  return JSON.stringify(map.paths);
}

// Points text for a list of points, in the formatPoints spelling.
function textOf(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return '[  ]';
  return '[ ' + points.map(([x, y]) => `Vector2( ${x}, ${y} )`).join(', ') + ' ]';
}

describe('card 2.7 A1: move edits one item and keeps the rest byte for byte', () => {
  it('moves item 1 of a three-point path; prefix, suffix, undo and redo are exact', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const original = map.paths[0].points;
    expect(codeOf(editor.movePoint(0, 1, 9, 10))).toBe('ok');
    expect(valuesOf(editor, 0)).toEqual([1, 2, 9, 10, 5, 6]);
    const edited = map.paths[0].points;
    const before = itemSpans(original);
    const after = itemSpans(edited);
    // Only item 1 changes: the text before it and the text from item 2 on are byte-identical.
    expect(edited.slice(0, after[1].start)).toBe(original.slice(0, before[1].start));
    expect(edited.slice(after[2].start)).toBe(original.slice(before[2].start));
    expect(editor.stats().bytes).toBe(original.length + edited.length);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.paths[0].points).toBe(original);
    expect(editor.stats().bytes).toBe(0);
    expect(codeOf(editor.redo())).toBe('ok');
    expect(map.paths[0].points).toBe(edited);
  });
});

describe('card 2.7 A2: insert keeps unedited items verbatim and preserves surrounding spacing', () => {
  it('inserts at 0, in the middle and at n of a two-point path; the old items keep their exact text', () => {
    const exact = [
      '[ Vector2( 7, 8 ), Vector2( 1, 2 ), Vector2( 3, 4 ) ]',
      '[ Vector2( 1, 2 ), Vector2( 7, 8 ), Vector2( 3, 4 ) ]',
      '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 7, 8 ) ]',
    ];
    const expectedValues = [
      [7, 8, 1, 2, 3, 4],
      [1, 2, 7, 8, 3, 4],
      [1, 2, 3, 4, 7, 8],
    ];
    for (let k = 0; k <= 2; k += 1) {
      const map = newMap();
      withPaths(map, [p2]);
      const editor = new PathEditor(map, PATH_HISTORY);
      const original = map.paths[0].points;
      expect(codeOf(editor.insertPoint(0, k, 7, 8))).toBe('ok');
      const text = map.paths[0].points;
      expect(text).toBe(exact[k]);
      // Old item i sits at index i before k, and at index i + 1 from k on.
      const spans = itemSpans(text);
      expect(spans.length).toBe(3);
      for (const i of [0, 1]) {
        const at = i < k ? i : i + 1;
        expect(text.slice(spans[at].start, spans[at].end)).toBe(i === 0 ? 'Vector2( 1, 2 )' : 'Vector2( 3, 4 )');
      }
      expect(valuesOf(editor, 0)).toEqual(expectedValues[k]);
      expect(codeOf(editor.undo())).toBe('ok');
      expect(map.paths[0].points).toBe(original);
    }
  });

  it('inserts at 0 of each empty-list spelling with the exact expected text', () => {
    const cases: Array<[string, string]> = [
      ['[  ]', '[ Vector2( 7, 8 ) ]'],
      ['[ ]', '[ Vector2( 7, 8 )]'],
      ['[]', '[Vector2( 7, 8 )]'],
    ];
    for (const [text, expected] of cases) {
      const map = newMap();
      withPaths(map, [text]);
      const editor = new PathEditor(map, PATH_HISTORY);
      expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('ok');
      expect(map.paths[0].points).toBe(expected);
      expect(valuesOf(editor, 0)).toEqual([7, 8]);
      expect(codeOf(editor.undo())).toBe('ok');
      expect(map.paths[0].points).toBe(text);
    }
  });
});

describe('card 2.7 A3: remove takes the item and its separator, refuses below two points', () => {
  it('removes the first, middle and last item of a five-point path with the exact resulting text', () => {
    const cases: Array<[number, string, number[]]> = [
      [0, '[ Vector2( 3, 4 ), Vector2( 5, 6 ), Vector2( 7, 8 ), Vector2( 9, 10 ) ]', [3, 4, 5, 6, 7, 8, 9, 10]],
      [2, '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 7, 8 ), Vector2( 9, 10 ) ]', [1, 2, 3, 4, 7, 8, 9, 10]],
      [4, '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 5, 6 ), Vector2( 7, 8 ) ]', [1, 2, 3, 4, 5, 6, 7, 8]],
    ];
    for (const [k, text, values] of cases) {
      const map = newMap();
      withPaths(map, [p5]);
      const editor = new PathEditor(map, PATH_HISTORY);
      const original = map.paths[0].points;
      expect(codeOf(editor.removePoint(0, k))).toBe('ok');
      expect(map.paths[0].points).toBe(text);
      expect(valuesOf(editor, 0)).toEqual(values);
      expect(codeOf(editor.undo())).toBe('ok');
      expect(map.paths[0].points).toBe(original);
    }
  });

  it('a three-point path goes down to two; a two-point path is refused with min-points', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.removePoint(0, 1))).toBe('ok');
    expect(map.paths[0].points).toBe('[ Vector2( 1, 2 ), Vector2( 5, 6 ) ]');
    expect(valuesOf(editor, 0)).toEqual([1, 2, 5, 6]);

    const two = newMap();
    withPaths(two, [p2]);
    const editorTwo = new PathEditor(two, PATH_HISTORY);
    const snapshot = snapshotOf(two);
    expect(codeOf(editorTwo.removePoint(0, 0))).toBe('min-points');
    expect(snapshotOf(two)).toBe(snapshot);
  });
});

describe('card 2.7 A4: delete removes one path and restores the same object', () => {
  it('deleting path 0 of a two-path map leaves the second; undo restores the same object', () => {
    const map = newMap();
    withPaths(map, [p3, '[ Vector2( 7, 8 ), Vector2( 9, 10 ) ]']);
    const editor = new PathEditor(map, PATH_HISTORY);
    const deleted = map.paths[0];
    const second = map.paths[1];
    expect(codeOf(editor.deletePath(0))).toBe('ok');
    expect(map.paths.length).toBe(1);
    expect(map.paths[0]).toBe(second);
    // A delete declares the length before (D2).
    expect(editor.stats().bytes).toBe(deleted.points.length);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.paths.length).toBe(2);
    expect(map.paths[0]).toBe(deleted);
    expect(map.paths[1]).toBe(second);
    expect(codeOf(editor.redo())).toBe('ok');
    expect(map.paths.length).toBe(1);
    expect(map.paths[0]).toBe(second);
  });
});

describe('card 2.7 A5: refusals leave the map exactly as it was', () => {
  it('refuses bad path indices for every operation and bad k values', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    const refusals: Array<[() => string, string]> = [
      [() => codeOf(editor.movePoint(-1, 0, 9, 9)), 'index'],
      [() => codeOf(editor.movePoint(1, 0, 9, 9)), 'index'],
      [() => codeOf(editor.insertPoint(-1, 0, 9, 9)), 'index'],
      [() => codeOf(editor.insertPoint(1, 0, 9, 9)), 'index'],
      [() => codeOf(editor.removePoint(-1, 0)), 'index'],
      [() => codeOf(editor.removePoint(1, 0)), 'index'],
      [() => codeOf(editor.deletePath(-1)), 'index'],
      [() => codeOf(editor.deletePath(1)), 'index'],
      [() => codeOf(editor.movePoint(0, 0.5, 9, 9)), 'index'],
      [() => codeOf(editor.insertPoint(0, 0.5, 9, 9)), 'index'],
      [() => codeOf(editor.removePoint(0, 0.5)), 'index'],
      [() => codeOf(editor.movePoint(0, -1, 9, 9)), 'index'],
      [() => codeOf(editor.movePoint(0, 3, 9, 9)), 'index'],
      [() => codeOf(editor.removePoint(0, -1)), 'index'],
      [() => codeOf(editor.removePoint(0, 3)), 'index'],
      [() => codeOf(editor.insertPoint(0, 4, 9, 9)), 'index'],
    ];
    for (const [op, expected] of refusals) {
      expect(op()).toBe(expected);
      expect(snapshotOf(map)).toBe(snapshot);
    }
    expect(editor.pointValues(-1)).toBeUndefined();
    expect(editor.pointValues(1)).toBeUndefined();
  });

  it('refuses non-finite and unrepresentable coordinates', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    const refusals: Array<[() => string, string]> = [
      [() => codeOf(editor.movePoint(0, 0, NaN, 2)), 'value'],
      [() => codeOf(editor.movePoint(0, 0, Infinity, 2)), 'value'],
      [() => codeOf(editor.insertPoint(0, 0, NaN, 2)), 'value'],
      [() => codeOf(editor.insertPoint(0, 0, Infinity, 2)), 'value'],
      [() => codeOf(editor.movePoint(0, 0, 2 ** -149, 2)), 'format'],
      [() => codeOf(editor.movePoint(0, 0, 1e21, 2)), 'format'],
      [() => codeOf(editor.movePoint(0, 0, 1e39, 2)), 'format'],
      [() => codeOf(editor.insertPoint(0, 0, 1e21, 2)), 'format'],
    ];
    for (const [op, expected] of refusals) {
      expect(op()).toBe(expected);
      expect(snapshotOf(map)).toBe(snapshot);
    }
  });

  it('refuses a no-op move, including -0 over a stored +0', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 1, 2))).toBe('noop');
    expect(snapshotOf(map)).toBe(snapshot);

    const zero = newMap();
    withPaths(zero, ['[ Vector2( 0, 0 ), Vector2( 5, 6 ) ]']);
    const editorZero = new PathEditor(zero, PATH_HISTORY);
    const snapshotZero = snapshotOf(zero);
    expect(codeOf(editorZero.movePoint(0, 0, -0, 0))).toBe('noop');
    expect(snapshotOf(zero)).toBe(snapshotZero);
  });

  it('refuses stored texts that do not parse, and min-points removals', () => {
    const bad1 = newMap();
    withPaths(bad1, ['[ Vector2( 1, 2 )']);
    const editorBad1 = new PathEditor(bad1, PATH_HISTORY);
    const snapshot1 = snapshotOf(bad1);
    expect(editorBad1.pointValues(0)).toBeUndefined();
    expect(codeOf(editorBad1.movePoint(0, 0, 9, 9))).toBe('format');
    expect(snapshotOf(bad1)).toBe(snapshot1);

    const bad2 = newMap();
    withPaths(bad2, ['[ Vector2( 1, 2 ), nope ]']);
    const editorBad2 = new PathEditor(bad2, PATH_HISTORY);
    const snapshot2 = snapshotOf(bad2);
    expect(editorBad2.pointValues(0)).toBeUndefined();
    expect(codeOf(editorBad2.movePoint(0, 0, 9, 9))).toBe('format');
    expect(snapshotOf(bad2)).toBe(snapshot2);

    const min2 = newMap();
    withPaths(min2, [p2]);
    const editorMin2 = new PathEditor(min2, PATH_HISTORY);
    const snapshotMin2 = snapshotOf(min2);
    expect(codeOf(editorMin2.removePoint(0, 0))).toBe('min-points');
    expect(snapshotOf(min2)).toBe(snapshotMin2);

    const min1 = newMap();
    withPaths(min1, ['[ Vector2( 1, 2 ) ]']);
    const editorMin1 = new PathEditor(min1, PATH_HISTORY);
    const snapshotMin1 = snapshotOf(min1);
    expect(codeOf(editorMin1.removePoint(0, 0))).toBe('min-points');
    expect(snapshotOf(min1)).toBe(snapshotMin1);
  });

  it('refuses a move with too-large when the declared bytes exceed a tiny bound', () => {
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, { maxSteps: 256, maxBytes: 2 ** 4 });
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('too-large');
    expect(snapshotOf(map)).toBe(snapshot);
  });

  it('refuses a delete of a path with a non-ASCII stored text with format', () => {
    const map = newMap();
    withPaths(map, [`[ Vector2( 1, 2 )${NBSP}, Vector2( 3, 4 ) ]`]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.deletePath(0))).toBe('format');
    expect(snapshotOf(map)).toBe(snapshot);
  });

  it('refuses a stored text over the length limit with format', () => {
    const map = newMap();
    withPaths(map, [`[${' '.repeat(2 ** 24)}]`]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('format');
    expect(snapshotOf(map)).toBe(snapshot);
  }, 30_000);

  it('refuses a stored text over the point-count limit with format', () => {
    const map = newMap();
    withPaths(map, ['[' + new Array<string>(10 ** 6 + 1).fill('Vector2(1,2)').join(',') + ']']);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('format');
    expect(snapshotOf(map)).toBe(snapshot);
  }, 30_000);

  it('the reach chain: an insert into an empty path, a refused removal, then an insert again', () => {
    const map = newMap();
    withPaths(map, ['[  ]']);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('ok');
    expect(valuesOf(editor, 0)).toEqual([7, 8]);
    const one = snapshotOf(map);
    expect(codeOf(editor.removePoint(0, 0))).toBe('min-points');
    expect(snapshotOf(map)).toBe(one);
    expect(codeOf(editor.insertPoint(0, 0, 5, 6))).toBe('ok');
    expect(valuesOf(editor, 0)).toEqual([5, 6, 7, 8]);
  });
});

describe('card 2.7 A6: text-length and point-count limits', () => {
  it('a move that reaches exactly 2**24 characters succeeds; one more, and an insert, are limit', () => {
    const item = 'Vector2( 9, 0 )';
    const text = '[ ' + item + ' '.repeat(2 ** 24 - 1 - '[  ]'.length - item.length) + ' ]';
    expect(text.length).toBe(2 ** 24 - 1);
    const map = newMap();
    withPaths(map, [text]);
    const editor = new PathEditor(map, PATH_HISTORY);
    // '9' becomes '10': one character longer, so the text reaches exactly 2**24.
    expect(codeOf(editor.movePoint(0, 0, 10, 0))).toBe('ok');
    expect(map.paths[0].points.length).toBe(2 ** 24);
    expect(editor.stats().bytes).toBe(2 ** 25 - 1);
    const reached = snapshotOf(map);
    const reachedText = map.paths[0].points;
    // One character more is refused.
    expect(codeOf(editor.movePoint(0, 0, 100, 0))).toBe('limit');
    expect(snapshotOf(map)).toBe(reached);
    // An insert past the limit is refused too.
    expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('limit');
    expect(map.paths[0].points).toBe(reachedText);
  }, 30_000);

  it('an insert into a path at the point-count limit is refused limit by the count', () => {
    const points = new Array<string>(10 ** 6).fill('Vector2(1,2)');
    const map = newMap();
    withPaths(map, ['[' + points.join(',') + ']']);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('limit');
    expect(snapshotOf(map)).toBe(snapshot);
  }, 30_000);
});

describe('card 2.7 A7: history', () => {
  it('undo on empty history is empty-history; a new edit after an undo clears redo; order holds across a delete', () => {
    const map = newMap();
    withPaths(map, [p3, p2]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.undo())).toBe('empty-history');
    expect(codeOf(editor.redo())).toBe('empty-history');
    const first = map.paths[0];
    const second = map.paths[1];
    const start = snapshotOf(map);

    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(editor.canRedo()).toBe(true);
    expect(codeOf(editor.insertPoint(0, 0, 4, 4))).toBe('ok');
    expect(editor.canRedo()).toBe(false);
    expect(codeOf(editor.redo())).toBe('empty-history');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(snapshotOf(map)).toBe(start);

    // Order across a delete and its undo.
    expect(codeOf(editor.movePoint(0, 1, 9, 9))).toBe('ok');
    expect(codeOf(editor.deletePath(1))).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.paths[1]).toBe(second);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.paths[0]).toBe(first);
    expect(snapshotOf(map)).toBe(start);
  });
});

describe('card 2.7 A8: separation from the layer stack', () => {
  it('path edits leave the layer stack history alone; its last layer edit still undoes', () => {
    const stack = new EditLayerStack({ width: 4, height: 4, channels: 4, maxSteps: 64, maxBytes: 1 << 20 });
    const id = must<number>(stack.addLayer('a'));
    const stackCanUndo = stack.canUndo();
    const map = newMap();
    withPaths(map, [p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(stack.canUndo()).toBe(stackCanUndo);
    expect(stack.layer(id)).toBeDefined();
    expect(codeOf(stack.undo())).toBe('ok');
    expect(stack.layer(id)).toBeUndefined();
  });
});

describe('card 2.7 A9: a sequence of edits and undos restores the array exactly', () => {
  it('move, insert, remove, delete, then four undos restore identity, order and text', () => {
    const map = newMap();
    withPaths(map, [p3, p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const recordA = map.paths[0];
    const recordB = map.paths[1];
    const start = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 1, 9, 9))).toBe('ok');
    expect(codeOf(editor.insertPoint(1, 0, 7, 8))).toBe('ok');
    // Path 0 has three points here, so the floor allows the removal.
    expect(codeOf(editor.removePoint(0, 0))).toBe('ok');
    expect(codeOf(editor.deletePath(1))).toBe('ok');
    expect(map.paths.length).toBe(1);
    for (let i = 0; i < 4; i += 1) {
      expect(codeOf(editor.undo())).toBe('ok');
    }
    expect(map.paths.length).toBe(2);
    expect(map.paths[0]).toBe(recordA);
    expect(map.paths[1]).toBe(recordB);
    expect(snapshotOf(map)).toBe(start);
  });
});

describe('card 2.7 A10: seeded self-check against a model of D5 and D6', () => {
  it('2**10 seeded operations agree with the model, refusals included', () => {
    const rnd = prng(1);
    const pick = (n: number): number => Math.floor(rnd() * n);
    // Integers and halves in [-32, 32]: each passes step 5 (exact as float32, short text).
    const coord = (): number => (pick(129) - 64) / 2;
    type Pt = readonly [number, number];
    const model: Pt[][] = [];
    for (let p = 0; p < 4; p += 1) {
      const n = pick(17); // zero to 2**4 points; empty paths are allowed (S0 item 4)
      const pts: Pt[] = [];
      for (let i = 0; i < n; i += 1) pts.push([coord(), coord()]);
      model.push(pts);
    }
    const map = newMap();
    map.paths = model.map((pts) => ({ ...map.paths[0], points: textOf(pts) }));
    const editor = new PathEditor(map, PATH_HISTORY);

    type Code = 'ok' | 'index' | 'noop' | 'min-points';
    const isIndex = (v: number, n: number): boolean => Number.isInteger(v) && v >= 0 && v < n;
    // The model applies D5 in step order, then D6 on arrays. Steps 2, 4, 5, 8, 9 and 10 cannot fail for these inputs.
    const modelMove = (p: number, k: number, x: number, y: number): Code => {
      if (!isIndex(p, model.length)) return 'index';
      const pts = model[p];
      if (!isIndex(k, pts.length)) return 'index';
      if (pts[k][0] === x && pts[k][1] === y) return 'noop';
      pts[k] = [x, y];
      return 'ok';
    };
    const modelInsert = (p: number, k: number, x: number, y: number): Code => {
      if (!isIndex(p, model.length)) return 'index';
      const pts = model[p];
      if (!(Number.isInteger(k) && k >= 0 && k <= pts.length)) return 'index';
      pts.splice(k, 0, [x, y]);
      return 'ok';
    };
    const modelRemove = (p: number, k: number): Code => {
      if (!isIndex(p, model.length)) return 'index';
      const pts = model[p];
      if (!isIndex(k, pts.length)) return 'index';
      if (pts.length < 3) return 'min-points';
      pts.splice(k, 1);
      return 'ok';
    };
    const modelDelete = (p: number): Code => {
      if (!isIndex(p, model.length)) return 'index';
      model.splice(p, 1);
      return 'ok';
    };

    const mix: Record<string, number> = {};
    const count = (key: string): void => {
      mix[key] = (mix[key] ?? 0) + 1;
    };
    const operations = 2 ** 10;
    for (let step = 0; step < operations; step += 1) {
      // Weights keep most operations live: about 40% moves, 30% inserts, 27% removes and 3% deletes.
      const roll = rnd();
      let kind = roll < 0.4 ? 0 : roll < 0.7 ? 1 : roll < 0.97 ? 2 : 3;
      // Path index from -1 to the path count; a valid index is preferred, so refusals stay a minority.
      const p = model.length > 0 && pick(10) < 9 ? pick(model.length) : pick(model.length + 2) - 1;
      const n = isIndex(p, model.length) ? model[p].length : 0;
      // Point index from -1 to n + 1, with a non-integer now and then; a valid index is preferred.
      const k = pick(12) === 0 ? 0.5 : isIndex(p, model.length) && pick(10) < 9 ? pick(n + 1) : pick(n + 3) - 1;
      // Phase 1 keeps at least one path, so the self-check runs on live paths; phase 2 empties the map.
      if (kind === 3 && model.length <= 1) kind = 0;
      const label = `step ${step}`;
      if (kind === 0) {
        // Sometimes repeat the stored value, so noop is exercised.
        const stored = isIndex(p, model.length) && isIndex(k, n) ? model[p][k] : undefined;
        const x = stored !== undefined && pick(6) === 0 ? stored[0] : coord();
        const y = stored !== undefined && pick(6) === 0 ? stored[1] : coord();
        const expected = modelMove(p, k, x, y);
        expect(codeOf(editor.movePoint(p, k, x, y)), label).toBe(expected);
        count(`move:${expected}`);
      } else if (kind === 1) {
        const x = coord();
        const y = coord();
        const expected = modelInsert(p, k, x, y);
        expect(codeOf(editor.insertPoint(p, k, x, y)), label).toBe(expected);
        count(`insert:${expected}`);
      } else if (kind === 2) {
        const expected = modelRemove(p, k);
        expect(codeOf(editor.removePoint(p, k)), label).toBe(expected);
        count(`remove:${expected}`);
      } else {
        const expected = modelDelete(p);
        expect(codeOf(editor.deletePath(p)), label).toBe(expected);
        count(`delete:${expected}`);
      }
      expect(map.paths.length, label).toBe(model.length);
      for (let i = 0; i < model.length; i += 1) {
        expect(valuesOf(editor, i), `${label} path ${i}`).toEqual(model[i].flat());
      }
    }
    const sizesPhase1 = model.map((pts) => pts.length);
    // Phase 2: delete every path. From then on every operation is an index refusal.
    while (model.length > 0) {
      expect(codeOf(editor.deletePath(0)), 'phase 2 delete').toBe('ok');
      model.splice(0, 1);
      count('phase2:delete:ok');
    }
    expect(map.paths.length).toBe(0);
    for (let step = 0; step < 16; step += 1) {
      const p = pick(3) - 1;
      const k = pick(3) - 1;
      expect(codeOf(editor.movePoint(p, k, 1, 1)), 'phase 2 move').toBe('index');
      expect(codeOf(editor.insertPoint(p, k, 1, 1)), 'phase 2 insert').toBe('index');
      expect(codeOf(editor.removePoint(p, k)), 'phase 2 remove').toBe('index');
      expect(codeOf(editor.deletePath(p)), 'phase 2 delete').toBe('index');
      count('phase2:index');
    }
    console.log(JSON.stringify({ seed: 1, operations, mix, pathSizesAtPhase1End: sizesPhase1, pathsAfterPhase2: model.length }));
  }, 30_000);
});

describe('card 2.7 A11: non-ASCII is refused', () => {
  it('parsePoints refuses a non-ASCII character; the editor returns format for such a stored path', () => {
    const text = `[ Vector2( 1, 2 )${NBSP}, Vector2( 3, 4 ) ]`;
    expect(() => parsePoints(text)).toThrow(WdPointsError);
    const map = newMap();
    withPaths(map, [text]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('format');
    expect(codeOf(editor.insertPoint(0, 0, 9, 9))).toBe('format');
    expect(codeOf(editor.removePoint(0, 0))).toBe('format');
    expect(codeOf(editor.deletePath(0))).toBe('format');
    expect(editor.pointValues(0)).toBeUndefined();
    expect(snapshotOf(map)).toBe(snapshot);
  });
});

describe('card 2.7 A12: item spans and splices', () => {
  it('each span parses as one point, and every splice keeps the characters outside its range', () => {
    expect(pointsTextOfOne(1, 2)).toBe('Vector2( 1, 2 )');
    const texts = [
      '[ Vector2( 1, 2 ),\tVector2( 3, 4 ),\r\nVector2( 5, 6 ) ]',
      '[Vector2(1,2),Vector2(3,4),Vector2(5,6)]',
      '[\tVector2( 1, 2 )\t,\tVector2( 3, 4 )\t,\tVector2( 5, 6 )\t]',
    ];
    for (const text of texts) {
      const spans = itemSpans(text);
      const n = spans.length;
      expect(n).toBe(3);
      for (const span of spans) {
        expect(parsePoints('[' + text.slice(span.start, span.end) + ']').length).toBe(2);
      }
      for (let k = 0; k < n; k += 1) {
        expect(spliceInsert(text, k, 7, 8)).toBe(
          text.slice(0, spans[k].start) + pointsTextOfOne(7, 8) + ', ' + text.slice(spans[k].start),
        );
        expect(spliceMove(text, k, 9, 9)).toBe(
          text.slice(0, spans[k].start) + pointsTextOfOne(9, 9) + text.slice(spans[k].end),
        );
        const [from, to] = k < n - 1 ? [spans[k].start, spans[k + 1].start] : [spans[n - 2].end, spans[n - 1].end];
        expect(spliceRemove(text, k)).toBe(text.slice(0, from) + text.slice(to));
      }
      // Insert after the last item.
      expect(spliceInsert(text, n, 7, 8)).toBe(
        text.slice(0, spans[n - 1].end) + ', ' + pointsTextOfOne(7, 8) + text.slice(spans[n - 1].end),
      );
    }
  });
});

describe('card 2.7 A13: round trip through the map file', () => {
  it('writeWdMap then readWdMap returns the same points texts and the same other path fields', () => {
    const map = newMap();
    withPaths(map, [p3, p2]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.movePoint(0, 1, 9, 10))).toBe('ok');
    expect(codeOf(editor.insertPoint(1, 0, 7, 8))).toBe('ok');
    expect(codeOf(editor.removePoint(0, 0))).toBe('ok');
    const back = readWdMap(writeWdMap(map));
    expect(back.paths.map((p) => p.points)).toEqual(map.paths.map((p) => p.points));
    expect(back.paths.map((p) => ({ ...p, points: '' }))).toEqual(map.paths.map((p) => ({ ...p, points: '' })));
  });
});

describe('card 2.7 A14: negative zero', () => {
  it('a move to -0 over a stored non-zero value stores 0 and reads back as +0', () => {
    const map = newMap();
    withPaths(map, [p2]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.movePoint(0, 0, -0, 2))).toBe('ok');
    expect(map.paths[0].points).toContain('Vector2( 0, 2 )');
    expect(map.paths[0].points).not.toContain('-0');
    expect(same(editor.pointValues(0), Float32Array.of(0, 2, 3, 4))).toBe(true);
  });

  it('a stored -0 is a noop against +0 under ===, and keeps its sign until it is edited', () => {
    const map = newMap();
    withPaths(map, ['[ Vector2( -0, 0 ), Vector2( 3, 4 ) ]']);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(same(editor.pointValues(0), Float32Array.of(-0, 0, 3, 4))).toBe(true);
    const snapshot = snapshotOf(map);
    expect(codeOf(editor.movePoint(0, 0, 0, 0))).toBe('noop');
    expect(snapshotOf(map)).toBe(snapshot);
    expect(codeOf(editor.movePoint(0, 1, 5, 6))).toBe('ok');
    expect(map.paths[0].points).toContain('Vector2( -0, 0 )');
    expect(same(editor.pointValues(0), Float32Array.of(-0, 0, 5, 6))).toBe(true);
  });
});

describe('card 2.7 A15: redo and removal outside the editor', () => {
  it('a redo whose record was removed directly throws, and redo is cleared', () => {
    const map = newMap();
    withPaths(map, [p3, p3, p2, p3]);
    const editor = new PathEditor(map, PATH_HISTORY);
    expect(codeOf(editor.deletePath(1))).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    map.paths.splice(0, 1);
    expect(() => editor.redo()).toThrow();
    expect(editor.canRedo()).toBe(false);
  });

  it('an undo of a text command whose record was removed changes only the detached record', () => {
    const map = newMap();
    withPaths(map, [p3, p2]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const record = map.paths[0];
    const original = record.points;
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('ok');
    map.paths.splice(0, 1);
    const remaining = snapshotOf(map);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(record.points).toBe(original);
    expect(snapshotOf(map)).toBe(remaining);
  });

  it('an undo of a delete whose record is already back in the array changes nothing and does not throw', () => {
    const map = newMap();
    withPaths(map, [p3, p2]);
    const editor = new PathEditor(map, PATH_HISTORY);
    const record = map.paths[0];
    expect(codeOf(editor.deletePath(0))).toBe('ok');
    map.paths.push(record);
    const before = snapshotOf(map);
    expect(() => editor.undo()).not.toThrow();
    expect(snapshotOf(map)).toBe(before);
  });
});

describe('card 2.7 A16: history constants and bus eviction', () => {
  it('PATH_HISTORY is 2**8 steps and 2**27 bytes; five commands of 2**25 bytes leave four', () => {
    expect(PATH_HISTORY.maxSteps).toBe(2 ** 8);
    expect(PATH_HISTORY.maxBytes).toBe(2 ** 27);
    const bus = new CommandBus(PATH_HISTORY);
    for (let i = 0; i < 5; i += 1) {
      const command: Command = {
        label: `closure ${i}`,
        bytes: 2 ** 25,
        apply: () => undefined,
        revert: () => undefined,
      };
      bus.execute(command);
    }
    expect(bus.stats()).toEqual({ steps: 4, bytes: 2 ** 27 });
  });
});
