// Card 2.8, detail v1.3 (on master at c5ed823): acceptance tests A1 to A12 for the region tool.
// RED stage: this file imports src/core/edit/region-edit.ts, which does not exist yet, so every test
// fails at collection. Nothing else should fail. Synthetic fixtures only; no map-derived figures.
import { describe, expect, it } from 'vitest';
import type { Verdict } from '../../src/core/edit/command.ts';
import { PATH_HISTORY, PathEditor } from '../../src/core/edit/path-edit.ts';
import { itemSpans } from '../../src/core/edit/points-splice.ts';
import { REGION_HISTORY, RegionEditor, type RegionVerdict } from '../../src/core/edit/region-edit.ts';
import { wdMapFromGd } from '../../src/core/formats/wonderdraft-map.ts';
import type { WdMap } from '../../src/core/formats/wonderdraft-map.ts';
import { readWdMap, writeWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';

type AnyVerdict<T> = RegionVerdict<T> | Verdict<T>;

// The value of an ok verdict; throws with the code otherwise.
function must<T>(v: AnyVerdict<T>): T {
  if (!v.ok) throw new Error(`verdict ${v.code}`);
  return v.value;
}

// 'ok', or the failure code.
function codeOf<T>(v: AnyVerdict<T>): string {
  return v.ok ? 'ok' : v.code;
}

// The values of one region's outline as numbers; throws if it has none.
function valuesOf(editor: RegionEditor, region: number): number[] {
  const values = editor.pointValues(region);
  if (values === undefined) throw new Error(`no values for region ${region}`);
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

const p2 = '[ Vector2( 7, 8 ), Vector2( 9.5, 10 ) ]';
const p3 = '[ Vector2( 1, 2 ), Vector2( 3, 4 ), Vector2( 5, 6 ) ]';
const NBSP = '\u00a0';

function newMap(): WdMap {
  return wdMapFromGd(makeSyntheticRoot());
}

// Replaces region 0's outline text with the given text.
function withRegionPoints(map: WdMap, text: string): void {
  map.territories.territories[0].points = text;
}

// Every field of region 0 except points, and every other region, as one comparable string.
function territoryFieldsOf(map: WdMap): string {
  return JSON.stringify(map.territories.territories.map((t) => ({ ...t, points: '' })));
}

function pathsSnapshotOf(map: WdMap): string {
  return JSON.stringify(map.paths);
}

// Points text for a list of points, in the formatPoints spelling.
function textOf(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return '[  ]';
  return '[ ' + points.map(([x, y]) => `Vector2( ${x}, ${y} )`).join(', ') + ' ]';
}

describe('card 2.8 A1: reading one region outline', () => {
  it('reads the synthetic territory and returns undefined for bad indices and bad stored text', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    expect(same(editor.pointValues(0), new Float32Array([7, 8, 9.5, 10]))).toBe(true);
    expect(editor.pointValues(-1)).toBeUndefined();
    expect(editor.pointValues(1)).toBeUndefined();
    expect(editor.pointValues(0.5)).toBeUndefined();
    withRegionPoints(map, `[ Vector2( 1, 2 )${NBSP}]`);
    expect(new RegionEditor(map).pointValues(0)).toBeUndefined();
    withRegionPoints(map, 'not points');
    expect(new RegionEditor(map).pointValues(0)).toBeUndefined();
  });
});

describe('card 2.8 A2: move edits one item and keeps the rest byte for byte', () => {
  it('moves item 1; item 0 is byte-identical, and undo and redo are exact', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    const original = map.territories.territories[0].points;
    expect(must(editor.movePoint(0, 1, 11, 12))).toBeUndefined();
    expect(valuesOf(editor, 0)).toEqual([7, 8, 11, 12]);
    const edited = map.territories.territories[0].points;
    const before = itemSpans(original);
    const after = itemSpans(edited);
    expect(edited.slice(0, after[1].start)).toBe(original.slice(0, before[1].start));
    expect(edited).toBe('[ Vector2( 7, 8 ), Vector2( 11, 12 ) ]');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(original);
    expect(codeOf(editor.redo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(edited);
  });

  it('a value equal to the stored one after Math.fround is a noop', () => {
    const map = newMap();
    withRegionPoints(map, '[ Vector2( 0.1, 0.2 ), Vector2( 1, 1 ) ]');
    const editor = new RegionEditor(map);
    expect(codeOf(editor.movePoint(0, 0, 0.1, 0.2))).toBe('noop');
    expect(codeOf(editor.movePoint(0, 0, Math.fround(0.1), Math.fround(0.2)))).toBe('noop');
    expect(editor.stats().steps).toBe(0);
  });

  it('refuses non-finite values and values with no fixed form', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    const snapshot = territoryFieldsOf(map);
    for (const [x, y] of [
      [Number.NaN, 1],
      [1, Number.NaN],
      [Number.POSITIVE_INFINITY, 1],
      [1, Number.NEGATIVE_INFINITY],
    ] as const) {
      expect(codeOf(editor.movePoint(0, 0, x, y))).toBe('value');
    }
    for (const v of [2 ** -149, 1e21, 1e39]) {
      expect(codeOf(editor.movePoint(0, 0, v, 1))).toBe('format');
    }
    expect(territoryFieldsOf(map)).toBe(snapshot);
    expect(map.territories.territories[0].points).toBe(p2);
  });
});

describe('card 2.8 A3: insert keeps unedited items verbatim', () => {
  it('inserts at 0, in the middle and at n with the exact expected text', () => {
    const exact = [
      '[ Vector2( 5, 6 ), Vector2( 7, 8 ), Vector2( 9.5, 10 ) ]',
      '[ Vector2( 7, 8 ), Vector2( 5, 6 ), Vector2( 9.5, 10 ) ]',
      '[ Vector2( 7, 8 ), Vector2( 9.5, 10 ), Vector2( 5, 6 ) ]',
    ];
    const expected = [
      [5, 6, 7, 8, 9.5, 10],
      [7, 8, 5, 6, 9.5, 10],
      [7, 8, 9.5, 10, 5, 6],
    ];
    for (let k = 0; k <= 2; k += 1) {
      const map = newMap();
      const editor = new RegionEditor(map);
      must(editor.insertPoint(0, k, 5, 6));
      expect(map.territories.territories[0].points).toBe(exact[k]);
      expect(valuesOf(editor, 0)).toEqual(expected[k]);
    }
  });

  it('inserts into an empty outline and refuses bad positions', () => {
    const map = newMap();
    withRegionPoints(map, '[  ]');
    const editor = new RegionEditor(map);
    expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('ok');
    expect(valuesOf(editor, 0)).toEqual([7, 8]);
    expect(codeOf(editor.insertPoint(0, -1, 1, 1))).toBe('index');
    expect(codeOf(editor.insertPoint(0, 3, 1, 1))).toBe('index');
    expect(codeOf(editor.insertPoint(0, 1.5, 1, 1))).toBe('index');
  });

  it('refuses an insert at the point-count limit with limit', () => {
    const map = newMap();
    withRegionPoints(map, '[' + new Array<string>(10 ** 6).fill('Vector2(1,2)').join(',') + ']');
    const editor = new RegionEditor(map);
    const snapshot = map.territories.territories[0].points;
    expect(codeOf(editor.insertPoint(0, 0, 7, 8))).toBe('limit');
    expect(map.territories.territories[0].points).toBe(snapshot);
  }, 30_000);
});

describe('card 2.8 A4: remove takes the item and its separator, refuses below two points', () => {
  it('removes a middle item and a last item with the exact resulting text', () => {
    const map = newMap();
    withRegionPoints(map, p3);
    const editor = new RegionEditor(map);
    expect(codeOf(editor.removePoint(0, 1))).toBe('ok');
    expect(map.territories.territories[0].points).toBe('[ Vector2( 1, 2 ), Vector2( 5, 6 ) ]');
    const second = newMap();
    withRegionPoints(second, p3);
    const editor2 = new RegionEditor(second);
    expect(codeOf(editor2.removePoint(0, 2))).toBe('ok');
    expect(second.territories.territories[0].points).toBe('[ Vector2( 1, 2 ), Vector2( 3, 4 ) ]');
  });

  it('three points go to two; two points are refused with min-points; a bad item index is index', () => {
    const map = newMap();
    withRegionPoints(map, p3);
    const editor = new RegionEditor(map);
    expect(codeOf(editor.removePoint(0, 0))).toBe('ok');
    expect(valuesOf(editor, 0)).toEqual([3, 4, 5, 6]);
    const two = map.territories.territories[0].points;
    expect(codeOf(editor.removePoint(0, 0))).toBe('min-points');
    expect(map.territories.territories[0].points).toBe(two);
    expect(codeOf(editor.removePoint(0, 5))).toBe('index');
    expect(codeOf(editor.removePoint(0, -1))).toBe('index');
    expect(codeOf(editor.removePoint(0, 0.5))).toBe('index');
  });
});

describe('card 2.8 A5: refusals leave the map exactly as it was', () => {
  it('refuses a bad region index for every operation', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    expect(codeOf(editor.movePoint(-1, 0, 1, 1))).toBe('index');
    expect(codeOf(editor.insertPoint(1, 0, 1, 1))).toBe('index');
    expect(codeOf(editor.removePoint(0.5, 0))).toBe('index');
    expect(map.territories.territories[0].points).toBe(p2);
  });

  it('refuses a stored text that is not ASCII and one that does not parse, with format', () => {
    for (const text of [`[ Vector2( 1, 2 )${NBSP}]`, 'not points']) {
      const map = newMap();
      withRegionPoints(map, text);
      const editor = new RegionEditor(map);
      expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('format');
      expect(map.territories.territories[0].points).toBe(text);
    }
  });

  it('a move reaching exactly 2**24 characters succeeds; one more character is limit', () => {
    const item = 'Vector2( 9, 0 )';
    const text = '[ ' + item + ' '.repeat(2 ** 24 - 1 - '[  ]'.length - item.length) + ' ]';
    expect(text.length).toBe(2 ** 24 - 1);
    const map = newMap();
    withRegionPoints(map, text);
    const editor = new RegionEditor(map);
    // '9' becomes '10': one character longer, so the text reaches exactly 2**24.
    expect(codeOf(editor.movePoint(0, 0, 10, 0))).toBe('ok');
    expect(map.territories.territories[0].points.length).toBe(2 ** 24);
    const reached = map.territories.territories[0].points;
    expect(codeOf(editor.movePoint(0, 0, 100, 0))).toBe('limit');
    expect(map.territories.territories[0].points).toBe(reached);
  }, 30_000);

  it('refuses an edit whose declared bytes exceed a tiny injected budget with too-large', () => {
    const map = newMap();
    const editor = new RegionEditor(map, { maxSteps: 2 ** 8, maxBytes: 1 });
    expect(codeOf(editor.movePoint(0, 0, 9, 9))).toBe('too-large');
    expect(map.territories.territories[0].points).toBe(p2);
  });
});

describe('card 2.8 A6: undo, redo and eviction', () => {
  it('each successful edit is one step; a refused edit adds none; undo restores the exact text', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    const original = map.territories.territories[0].points;
    expect(codeOf(editor.movePoint(0, 0, 1, 1))).toBe('ok');
    const edited = map.territories.territories[0].points;
    expect(editor.stats().steps).toBe(1);
    expect(codeOf(editor.movePoint(0, 0, Number.NaN, 1))).toBe('value');
    expect(editor.stats().steps).toBe(1);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(original);
    expect(codeOf(editor.redo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(edited);
    expect(editor.canUndo()).toBe(true);
    expect(editor.canRedo()).toBe(false);
  });

  it('with a two-step budget a third edit evicts the oldest', () => {
    const map = newMap();
    const editor = new RegionEditor(map, { maxSteps: 2, maxBytes: 2 ** 27 });
    expect(codeOf(editor.movePoint(0, 0, 1, 1))).toBe('ok');
    const afterFirst = map.territories.territories[0].points;
    expect(codeOf(editor.movePoint(0, 0, 2, 2))).toBe('ok');
    expect(codeOf(editor.movePoint(0, 0, 3, 3))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(afterFirst);
    expect(editor.canUndo()).toBe(false);
  });

  it('with a byte budget, eviction is by bytes and stats reports steps and bytes', () => {
    const map = newMap();
    const probe = new RegionEditor(map);
    const original = map.territories.territories[0].points;
    expect(codeOf(probe.movePoint(0, 0, 1, 1))).toBe('ok');
    const oneCommand = probe.stats().bytes;
    expect(oneCommand).toBe(original.length + map.territories.territories[0].points.length);
    const map2 = newMap();
    const editor = new RegionEditor(map2, { maxSteps: 2 ** 8, maxBytes: oneCommand * 2 });
    expect(codeOf(editor.movePoint(0, 0, 1, 1))).toBe('ok');
    const afterFirst = map2.territories.territories[0].points;
    expect(codeOf(editor.movePoint(0, 0, 2, 2))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.movePoint(0, 0, 3, 3))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map2.territories.territories[0].points).toBe(afterFirst);
  });
});

describe('card 2.8 A7: the region tool has its own history', () => {
  it('a region undo leaves the path text unchanged, and a path undo leaves the region text unchanged', () => {
    const map = newMap();
    map.paths = [{ ...map.paths[0], points: p2 }];
    const region = new RegionEditor(map, REGION_HISTORY);
    const path = new PathEditor(map, PATH_HISTORY);
    const regionText = map.territories.territories[0].points;
    const pathText = map.paths[0].points;
    expect(codeOf(region.movePoint(0, 0, 1, 1))).toBe('ok');
    expect(codeOf(path.movePoint(0, 0, 3, 4))).toBe('ok');
    expect(codeOf(region.undo())).toBe('ok');
    expect(map.territories.territories[0].points).toBe(regionText);
    expect(map.paths[0].points).not.toBe(pathText);
    expect(codeOf(path.undo())).toBe('ok');
    expect(map.paths[0].points).toBe(pathText);
    expect(REGION_HISTORY).toEqual({ maxSteps: 2 ** 8, maxBytes: 2 ** 27 });
    expect(PATH_HISTORY).toEqual({ maxSteps: 2 ** 8, maxBytes: 2 ** 27 });
  });
});

describe('card 2.8 A8: other fields are untouched', () => {
  it('after each successful edit every other field, region and path record is unchanged', () => {
    const map = newMap();
    const fields = territoryFieldsOf(map);
    const paths = pathsSnapshotOf(map);
    const count = map.territories.territories.length;
    const editor = new RegionEditor(map);
    expect(codeOf(editor.movePoint(0, 0, 1, 1))).toBe('ok');
    expect(territoryFieldsOf(map)).toBe(fields);
    expect(pathsSnapshotOf(map)).toBe(paths);
    expect(codeOf(editor.insertPoint(0, 1, 2, 2))).toBe('ok');
    expect(territoryFieldsOf(map)).toBe(fields);
    expect(pathsSnapshotOf(map)).toBe(paths);
    expect(codeOf(editor.removePoint(0, 0))).toBe('ok');
    expect(territoryFieldsOf(map)).toBe(fields);
    expect(pathsSnapshotOf(map)).toBe(paths);
    expect(map.territories.territories.length).toBe(count);
  });
});

describe('card 2.8 A9: the declared surface', () => {
  it('exports exactly the declared members and no create or delete method', () => {
    const names = Object.getOwnPropertyNames(RegionEditor.prototype)
      .filter((n) => n !== 'constructor')
      .sort();
    expect(names).toEqual(
      [
        'canRedo',
        'canUndo',
        'insertPoint',
        'movePoint',
        'pointValues',
        'redo',
        'removePoint',
        'stats',
        'undo',
      ].sort(),
    );
    for (const name of names) {
      expect(name).not.toMatch(/^(create|delete|add|removeRegion)/);
    }
    expect(Object.keys(REGION_HISTORY).sort()).toEqual(['maxBytes', 'maxSteps']);
    expect(REGION_HISTORY.maxSteps).toBe(2 ** 8);
    expect(REGION_HISTORY.maxBytes).toBe(2 ** 27);
  });
});

describe('card 2.8 A10: closure is not an action (R2)', () => {
  it('first and last items are ordinary, and a move may repeat the first point', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    expect(codeOf(editor.movePoint(0, 0, 1, 2))).toBe('ok');
    expect(codeOf(editor.movePoint(0, 1, 3, 4))).toBe('ok');
    expect(codeOf(editor.movePoint(0, 1, 7, 8))).toBe('ok');
    expect(map.territories.territories[0].points).toBe('[ Vector2( 1, 2 ), Vector2( 7, 8 ) ]');
    const before = Object.keys(map.territories.territories[0]).sort();
    expect(codeOf(editor.movePoint(0, 0, 7, 8))).toBe('ok');
    expect(map.territories.territories[0].points).toBe('[ Vector2( 7, 8 ), Vector2( 7, 8 ) ]');
    expect(Object.keys(map.territories.territories[0]).sort()).toEqual(before);
  });
});

describe('card 2.8 A11: seeded model with a coverage guard', () => {
  for (const seed of [11, 29, 47]) {
    it(`seed ${seed}: 2**10 operations agree with the model, and each kind is exercised`, () => {
      const rand = prng(seed);
      const map = newMap();
      const model: Array<[number, number]> = [
        [1, 2],
        [3, 4],
        [5, 6],
        [7, 8],
      ];
      withRegionPoints(map, textOf(model));
      const editor = new RegionEditor(map);
      const counts = { move: 0, insert: 0, remove: 0, noop: 0, minPoints: 0, index: 0 };
      const flat = (): number[] => model.flat();

      for (let i = 0; i < 2 ** 10; i += 1) {
        const r = rand();
        const n = model.length;
        const op = r < 0.4 ? 'move' : r < 0.7 ? 'insert' : 'remove';
        const outOfRange = i % 16 === 0;
        const repeat = op === 'move' && i % 16 === 1;
        if (op === 'move') {
          const k = outOfRange ? n : Math.floor(rand() * n);
          let x = Math.floor(rand() * 20);
          let y = Math.floor(rand() * 20);
          if (repeat) {
            [x, y] = model[k];
          }
          const code = codeOf(editor.movePoint(0, k, x, y));
          if (outOfRange) {
            expect(code).toBe('index');
            counts.index += 1;
            continue;
          }
          if (repeat) {
            expect(code).toBe('noop');
            counts.noop += 1;
            continue;
          }
          // A random pick can land on the point's own value: that is a legitimate noop, not a move.
          if (model[k][0] === x && model[k][1] === y) {
            expect(code).toBe('noop');
            counts.noop += 1;
            continue;
          }
          expect(code).toBe('ok');
          counts.move += 1;
          model[k] = [x, y];
        } else if (op === 'insert') {
          const k = outOfRange ? n + 1 : Math.floor(rand() * (n + 1));
          const x = Math.floor(rand() * 20);
          const y = Math.floor(rand() * 20);
          const code = codeOf(editor.insertPoint(0, k, x, y));
          if (outOfRange) {
            expect(code).toBe('index');
            counts.index += 1;
            continue;
          }
          expect(code).toBe('ok');
          counts.insert += 1;
          model.splice(k, 0, [x, y]);
        } else {
          const k = outOfRange ? n : Math.floor(rand() * n);
          const code = codeOf(editor.removePoint(0, k));
          if (outOfRange) {
            expect(code).toBe('index');
            counts.index += 1;
            continue;
          }
          if (n === 2) {
            expect(code).toBe('min-points');
            counts.minPoints += 1;
            continue;
          }
          expect(code).toBe('ok');
          counts.remove += 1;
          model.splice(k, 1);
        }
        expect(valuesOf(editor, 0)).toEqual(flat());
        expect(new RegionEditor(map).pointValues(0)).toEqual(new Float32Array(flat()));
      }

      // Phase 2: remove until the floor, then check the refusal and that an insert still succeeds.
      while (model.length > 2) {
        expect(codeOf(editor.removePoint(0, 0))).toBe('ok');
        model.splice(0, 1);
        expect(valuesOf(editor, 0)).toEqual(flat());
        counts.remove += 1;
      }
      expect(codeOf(editor.removePoint(0, 0))).toBe('min-points');
      counts.minPoints += 1;
      expect(codeOf(editor.insertPoint(0, 0, 9, 9))).toBe('ok');
      model.splice(0, 0, [9, 9]);
      expect(valuesOf(editor, 0)).toEqual(flat());

      expect(counts.move).toBeGreaterThanOrEqual(2 ** 4);
      expect(counts.insert).toBeGreaterThanOrEqual(2 ** 4);
      expect(counts.remove).toBeGreaterThanOrEqual(2 ** 4);
      expect(counts.noop).toBeGreaterThanOrEqual(1);
      expect(counts.minPoints).toBeGreaterThanOrEqual(1);
      expect(counts.index).toBeGreaterThanOrEqual(1);
    }, 30_000);
  }
});

describe('card 2.8 A12: round trip through the map file', () => {
  it('writeWdMap then readWdMap returns the same region texts and the same other region fields', () => {
    const map = newMap();
    const editor = new RegionEditor(map);
    expect(codeOf(editor.movePoint(0, 1, 11, 12))).toBe('ok');
    expect(codeOf(editor.insertPoint(0, 0, 1, 2))).toBe('ok');
    expect(codeOf(editor.removePoint(0, 2))).toBe('ok');
    const back = readWdMap(writeWdMap(map));
    expect(back.territories.territories.map((t) => t.points)).toEqual(
      map.territories.territories.map((t) => t.points),
    );
    expect(back.territories.territories.map((t) => ({ ...t, points: '' }))).toEqual(
      map.territories.territories.map((t) => ({ ...t, points: '' })),
    );
  });
});
