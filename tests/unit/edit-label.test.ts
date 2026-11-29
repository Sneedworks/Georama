// Card 2.9, detail v1.2 (on master at be0b2e6): acceptance tests A1 to A11 for the label tool.
// RED stage: this file imports src/core/edit/label-edit.ts, which does not exist yet, so every test
// fails at collection. Nothing else should fail. Synthetic fixtures only; no map-derived figures.
import { describe, expect, it } from 'vitest';
import type { Verdict } from '../../src/core/edit/command.ts';
import { LABEL_HISTORY, LabelEditor, type LabelVerdict } from '../../src/core/edit/label-edit.ts';
import { PATH_HISTORY, PathEditor } from '../../src/core/edit/path-edit.ts';
import type { PathVerdict } from '../../src/core/edit/path-edit.ts';
import { REGION_HISTORY, RegionEditor } from '../../src/core/edit/region-edit.ts';
import type { RegionVerdict } from '../../src/core/edit/region-edit.ts';
import { wdMapFromGd } from '../../src/core/formats/wonderdraft-map.ts';
import type { Vec2, WdMap } from '../../src/core/formats/wonderdraft-map.ts';
import { readWdMap, writeWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';

type AnyVerdict<T> = LabelVerdict<T> | Verdict<T> | PathVerdict<T> | RegionVerdict<T>;

// The value of an ok verdict; throws with the code otherwise.
function must<T>(v: AnyVerdict<T>): T {
  if (!v.ok) throw new Error(`verdict ${v.code}`);
  return v.value;
}

// 'ok', or the failure code.
function codeOf<T>(v: AnyVerdict<T>): string {
  return v.ok ? 'ok' : v.code;
}

function sameText(a: string | undefined, b: string): boolean {
  return a !== undefined && a === b;
}

// Object.is on both coordinates, so -0 and +0 differ and no rounding is hidden.
function samePosition(a: Vec2 | undefined, x: number, y: number): boolean {
  return a !== undefined && Object.is(a.x, x) && Object.is(a.y, y);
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

const NBSP = '\u00a0';

function newMap(): WdMap {
  return wdMapFromGd(makeSyntheticRoot());
}

// Every field of every label except the two the tool may edit, as one comparable string.
// glowSize may be a bigint, which JSON cannot serialize, so it is compared as text.
function labelFieldsOf(map: WdMap): string {
  return JSON.stringify(
    map.labels.map((l) => ({
      ...l,
      text: '',
      position: null,
      glowSize: typeof l.glowSize === 'bigint' ? l.glowSize.toString() : l.glowSize,
    })),
  );
}

function labelTextsOf(map: WdMap): string[] {
  return map.labels.map((l) => l.text);
}

function labelPositionsOf(map: WdMap): Array<{ x: number; y: number }> {
  return map.labels.map((l) => ({ x: l.position.x, y: l.position.y }));
}

describe('card 2.9 A1: reading one label', () => {
  it('reads the synthetic labels and returns undefined for bad indices', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(sameText(editor.text(0), 'Northmill')).toBe(true);
    expect(sameText(editor.text(1), 'Southford')).toBe(true);
    expect(samePosition(editor.position(0), 50, 60)).toBe(true);
    expect(editor.text(-1)).toBeUndefined();
    expect(editor.text(2)).toBeUndefined();
    expect(editor.text(0.5)).toBeUndefined();
    expect(editor.position(-1)).toBeUndefined();
    expect(editor.position(2)).toBeUndefined();
    expect(editor.position(0.5)).toBeUndefined();
  });

  it('returns a copy of the position: writing to it leaves the record unchanged', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const position = editor.position(0);
    if (position === undefined) throw new Error('no position');
    position.x = 999;
    position.y = 999;
    expect(samePosition(editor.position(0), 50, 60)).toBe(true);
    expect(samePosition(map.labels[0].position, 50, 60)).toBe(true);
  });
});

describe('card 2.9 A2: text', () => {
  it('sets one label text exactly and leaves every other field and label untouched', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const fields = labelFieldsOf(map);
    const other = labelTextsOf(map)[1];
    const positions = labelPositionsOf(map);
    expect(must(editor.setText(0, 'Northmill Keep'))).toBeUndefined();
    expect(labelPositionsOf(map)).toEqual(positions);
    expect(sameText(editor.text(0), 'Northmill Keep')).toBe(true);
    expect(map.labels[1].text).toBe(other);
    expect(labelFieldsOf(map)).toBe(fields);
    expect(map.labels.length).toBe(2);
  });

  it('is a noop for the same text', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.setText(0, 'Northmill'))).toBe('noop');
    expect(editor.stats().steps).toBe(0);
  });

  it('refuses a text over 2**24 characters with limit', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const text = 'a'.repeat(2 ** 24 + 1);
    expect(codeOf(editor.setText(0, text))).toBe('limit');
    expect(sameText(editor.text(0), 'Northmill')).toBe(true);
  }, 30_000);

  it('refuses control characters with format, including a C1 control', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    for (const bad of [`a\u0000b`, `a\nb`, `a\u007fb`, `a\u0085b`]) {
      expect(codeOf(editor.setText(0, bad))).toBe('format');
      expect(sameText(editor.text(0), 'Northmill')).toBe(true);
    }
  });

  it('accepts and stores non-ASCII printable text exactly', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const text = 'Æsir Ñandú';
    expect(codeOf(editor.setText(0, text))).toBe('ok');
    expect(map.labels[0].text).toBe(text);
  });
});

describe('card 2.9 A3: position', () => {
  it('moves one label exactly, without rounding, and leaves the text and other fields alone', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const fields = labelFieldsOf(map);
    expect(codeOf(editor.moveTo(0, 51.5, 60.5))).toBe('ok');
    expect(samePosition(editor.position(0), 51.5, 60.5)).toBe(true);
    expect(sameText(editor.text(0), 'Northmill')).toBe(true);
    expect(labelFieldsOf(map)).toBe(fields);
  });

  it('stores a coordinate that is not representable in float32 as given', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.moveTo(0, 0.1, 0.2))).toBe('ok');
    const position = map.labels[0].position;
    expect(Object.is(position.x, 0.1)).toBe(true);
    expect(Object.is(position.y, 0.2)).toBe(true);
    expect(position.x).not.toBe(Math.fround(0.1));
  });

  it('is a noop for the same position and refuses non-finite coordinates with value', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.moveTo(0, 50, 60))).toBe('noop');
    for (const [x, y] of [
      [Number.NaN, 1],
      [1, Number.NaN],
      [Number.POSITIVE_INFINITY, 1],
      [1, Number.NEGATIVE_INFINITY],
    ] as const) {
      expect(codeOf(editor.moveTo(0, x, y))).toBe('value');
    }
    expect(samePosition(editor.position(0), 50, 60)).toBe(true);
  });
});

describe('card 2.9 A4: index refusals', () => {
  it('refuses a bad label index for both operations and leaves the map as it was', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const texts = labelTextsOf(map);
    const positions = labelPositionsOf(map);
    const fields = labelFieldsOf(map);
    for (const index of [-1, 2, 0.5]) {
      expect(codeOf(editor.setText(index, 'X'))).toBe('index');
      expect(codeOf(editor.moveTo(index, 1, 2))).toBe('index');
    }
    expect(labelTextsOf(map)).toEqual(texts);
    expect(labelPositionsOf(map)).toEqual(positions);
    expect(labelFieldsOf(map)).toBe(fields);
    expect(editor.stats().steps).toBe(0);
  });
});

describe('card 2.9 A5: byte budget', () => {
  it('refuses a text edit over a one-byte budget with too-large, while a move succeeds', () => {
    const map = newMap();
    const editor = new LabelEditor(map, { maxSteps: 2 ** 8, maxBytes: 1 });
    expect(codeOf(editor.setText(0, 'Northmill Keep'))).toBe('too-large');
    expect(sameText(editor.text(0), 'Northmill')).toBe(true);
    expect(codeOf(editor.moveTo(0, 1, 1))).toBe('ok');
    expect(samePosition(editor.position(0), 1, 1)).toBe(true);
  });
});

describe('card 2.9 A5b: the default byte budget and a maximal text', () => {
  it('accepts a text of 2**24 characters under the default budget and declares its bytes', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    const text = 'a'.repeat(2 ** 24);
    expect(codeOf(editor.setText(0, text))).toBe('ok');
    expect(map.labels[0].text.length).toBe(2 ** 24);
    // The step declares the text before plus the text after, so the default 2^27 budget never binds.
    expect(editor.stats().bytes).toBe('Northmill'.length + 2 ** 24);
    expect(editor.stats().steps).toBe(1);
  }, 30_000);
});

describe('card 2.9 A6: undo, redo and eviction', () => {
  it('each successful edit is one step; a refused edit adds none; undo restores the exact value', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.setText(0, 'AAAA'))).toBe('ok');
    const text = map.labels[0].text;
    expect(editor.stats().steps).toBe(1);
    expect(codeOf(editor.setText(0, 'a\u0000b'))).toBe('format');
    expect(editor.stats().steps).toBe(1);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(sameText(map.labels[0].text, 'Northmill')).toBe(true);
    expect(codeOf(editor.redo())).toBe('ok');
    expect(map.labels[0].text).toBe(text);
    expect(editor.canUndo()).toBe(true);
    expect(editor.canRedo()).toBe(false);
  });

  it('restores the exact position on undo', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.moveTo(0, 7, 8))).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(samePosition(editor.position(0), 50, 60)).toBe(true);
  });

  it('with a two-step budget a third edit evicts the oldest', () => {
    const map = newMap();
    const editor = new LabelEditor(map, { maxSteps: 2, maxBytes: 2 ** 27 });
    expect(codeOf(editor.setText(0, 'AAAAAAAAA'))).toBe('ok');
    const afterFirst = map.labels[0].text;
    expect(codeOf(editor.setText(0, 'BBBBBBBBB'))).toBe('ok');
    expect(codeOf(editor.setText(0, 'CCCCCCCCC'))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.labels[0].text).toBe(afterFirst);
    expect(editor.canUndo()).toBe(false);
  });

  it('with a byte budget, eviction is by bytes and stats reports steps and bytes', () => {
    const map = newMap();
    const editor = new LabelEditor(map, { maxSteps: 2 ** 8, maxBytes: 36 });
    expect(codeOf(editor.setText(0, 'AAAAAAAAA'))).toBe('ok');
    const afterFirst = map.labels[0].text;
    expect(editor.stats().bytes).toBe('Northmill'.length + 'AAAAAAAAA'.length);
    expect(codeOf(editor.setText(0, 'BBBBBBBBB'))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.setText(0, 'CCCCCCCCC'))).toBe('ok');
    expect(editor.stats().steps).toBe(2);
    expect(codeOf(editor.undo())).toBe('ok');
    expect(codeOf(editor.undo())).toBe('ok');
    expect(map.labels[0].text).toBe(afterFirst);
  });
});

describe('card 2.9 A7: the label tool has its own history', () => {
  it('an undo in one editor leaves the other editors unchanged', () => {
    const map = newMap();
    map.paths = [{ ...map.paths[0], points: '[ Vector2( 7, 8 ), Vector2( 9.5, 10 ) ]' }];
    const label = new LabelEditor(map, LABEL_HISTORY);
    const region = new RegionEditor(map, REGION_HISTORY);
    const path = new PathEditor(map, PATH_HISTORY);
    const regionText = map.territories.territories[0].points;
    const pathText = map.paths[0].points;
    expect(codeOf(label.setText(0, 'Changed'))).toBe('ok');
    expect(codeOf(region.movePoint(0, 0, 1, 1))).toBe('ok');
    expect(codeOf(path.movePoint(0, 0, 3, 4))).toBe('ok');
    expect(codeOf(label.undo())).toBe('ok');
    expect(sameText(map.labels[0].text, 'Northmill')).toBe(true);
    expect(map.territories.territories[0].points).not.toBe(regionText);
    expect(map.paths[0].points).not.toBe(pathText);
    expect(LABEL_HISTORY).toEqual({ maxSteps: 2 ** 8, maxBytes: 2 ** 27 });
    expect(REGION_HISTORY).toEqual({ maxSteps: 2 ** 8, maxBytes: 2 ** 27 });
    expect(PATH_HISTORY).toEqual({ maxSteps: 2 ** 8, maxBytes: 2 ** 27 });
  });
});

describe('card 2.9 A8: other fields are untouched', () => {
  it('after each successful edit every other field, label and the label count are unchanged', () => {
    const map = newMap();
    const fields = labelFieldsOf(map);
    const count = map.labels.length;
    const otherText = map.labels[1].text;
    const positions = labelPositionsOf(map);
    const editor = new LabelEditor(map);
    expect(codeOf(editor.setText(0, 'Northmill Keep'))).toBe('ok');
    expect(labelFieldsOf(map)).toBe(fields);
    expect(labelPositionsOf(map)).toEqual(positions);
    expect(codeOf(editor.moveTo(0, 1, 2))).toBe('ok');
    expect(labelFieldsOf(map)).toBe(fields);
    expect(map.labels.length).toBe(count);
    expect(map.labels[1].text).toBe(otherText);
  });
});

describe('card 2.9 A9: the declared surface', () => {
  it('exports exactly the declared members and no create or delete method', () => {
    const names = Object.getOwnPropertyNames(LabelEditor.prototype)
      .filter((n) => n !== 'constructor')
      .sort();
    expect(names).toEqual(
      ['canRedo', 'canUndo', 'moveTo', 'position', 'redo', 'setText', 'stats', 'text', 'undo'].sort(),
    );
    for (const name of names) {
      expect(name).not.toMatch(/^(create|delete|add|removeLabel)/);
    }
    expect(Object.keys(LABEL_HISTORY).sort()).toEqual(['maxBytes', 'maxSteps']);
    expect(LABEL_HISTORY.maxSteps).toBe(2 ** 8);
    expect(LABEL_HISTORY.maxBytes).toBe(2 ** 27);
  });
});

describe('card 2.9 A10: round trip through the map file', () => {
  it('writeWdMap then readWdMap returns the same texts and positions', () => {
    const map = newMap();
    const editor = new LabelEditor(map);
    expect(codeOf(editor.setText(0, 'Northmill Keep'))).toBe('ok');
    expect(codeOf(editor.moveTo(1, 71.5, 80.5))).toBe('ok');
    const back = readWdMap(writeWdMap(map));
    expect(back.labels.map((l) => l.text)).toEqual(map.labels.map((l) => l.text));
    expect(back.labels.map((l) => ({ x: l.position.x, y: l.position.y }))).toEqual(
      map.labels.map((l) => ({ x: l.position.x, y: l.position.y })),
    );
  });
});

describe('card 2.9 A11: seeded model with a coverage guard', () => {
  for (const seed of [13, 41]) {
    it(`seed ${seed}: 2**10 operations agree with the model, and each kind is exercised`, () => {
      const rand = prng(seed);
      const map = newMap();
      const model = { text: map.labels[0].text, x: map.labels[0].position.x, y: map.labels[0].position.y };
      const editor = new LabelEditor(map);
      const counts = { text: 0, move: 0, noop: 0, index: 0 };

      for (let i = 0; i < 2 ** 10; i += 1) {
        const r = rand();
        const outOfRange = i % 16 === 0;
        const repeat = i % 16 === 1;
        if (r < 0.5) {
          const value = repeat ? model.text : `T${Math.floor(rand() * 20)}`;
          const index = outOfRange ? 2 : 0;
          const code = codeOf(editor.setText(index, value));
          if (outOfRange) {
            expect(code).toBe('index');
            counts.index += 1;
            continue;
          }
          if (value === model.text) {
            expect(code).toBe('noop');
            counts.noop += 1;
            continue;
          }
          expect(code).toBe('ok');
          counts.text += 1;
          model.text = value;
        } else {
          const x = repeat ? model.x : Math.floor(rand() * 20);
          const y = repeat ? model.y : Math.floor(rand() * 20);
          const index = outOfRange ? 2 : 0;
          const code = codeOf(editor.moveTo(index, x, y));
          if (outOfRange) {
            expect(code).toBe('index');
            counts.index += 1;
            continue;
          }
          if (x === model.x && y === model.y) {
            expect(code).toBe('noop');
            counts.noop += 1;
            continue;
          }
          expect(code).toBe('ok');
          counts.move += 1;
          model.x = x;
          model.y = y;
        }
        expect(map.labels[0].text).toBe(model.text);
        expect(Object.is(map.labels[0].position.x, model.x)).toBe(true);
        expect(Object.is(map.labels[0].position.y, model.y)).toBe(true);
        expect(sameText(new LabelEditor(map).text(0), model.text)).toBe(true);
      }

      expect(counts.text).toBeGreaterThanOrEqual(2 ** 4);
      expect(counts.move).toBeGreaterThanOrEqual(2 ** 4);
      expect(counts.noop).toBeGreaterThanOrEqual(1);
      expect(counts.index).toBeGreaterThanOrEqual(1);
    }, 30_000);
  }
});
