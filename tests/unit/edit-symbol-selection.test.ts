import { describe, expect, it } from 'vitest';
import { anchorsInRect, MAX_SYMBOL_IDS } from '../../src/core/edit/symbol-selection.ts';

const anchors = [
  { id: 9, x: 4, y: 4 }, { id: 3, x: 0, y: 0 },
  { id: 7, x: 2, y: 3 }, { id: 5, x: -1, y: 2 },
];

describe('symbol anchor selection', () => {
  it('includes edges, normalizes reverse drags, and sorts stable IDs', () => {
    const rect = { x0: 4, y0: 4, x1: 0, y1: 0 };
    const before = anchors.map(a => ({ ...a }));
    expect(anchorsInRect(anchors, rect)).toEqual({ ok: true, value: [3, 7, 9] });
    expect(anchorsInRect([...anchors].reverse(), rect)).toEqual({ ok: true, value: [3, 7, 9] });
    expect(anchors).toEqual(before);
  });

  it('supports a zero-area query, empty input and empty hits', () => {
    expect(anchorsInRect(anchors, { x0: 2, y0: 3, x1: 2, y1: 3 })).toEqual({ ok: true, value: [7] });
    const rect = { x0: 20, y0: 20, x1: 21, y1: 21 };
    expect(anchorsInRect(anchors, rect)).toEqual({ ok: true, value: [] });
    expect(anchorsInRect([], rect)).toEqual({ ok: true, value: [] });
  });

  it('handles extreme finite coordinates without subtracting them', () => {
    const n = Number.MAX_VALUE;
    expect(anchorsInRect([{ id: 0, x: n, y: -n }], { x0: -n, y0: -n, x1: n, y1: n }))
      .toEqual({ ok: true, value: [0] });
  });

  it('refuses invalid bounds, coordinates and duplicate or invalid IDs', () => {
    const rect = { x0: 0, y0: 0, x1: 4, y1: 4 };
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(anchorsInRect(anchors, { ...rect, x1: bad })).toEqual({ ok: false, code: 'range' });
      expect(anchorsInRect([{ id: 1, x: bad, y: 0 }], rect)).toEqual({ ok: false, code: 'range' });
    }
    for (const id of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(anchorsInRect([{ id, x: 0, y: 0 }], rect)).toEqual({ ok: false, code: 'range' });
    }
    expect(anchorsInRect([anchors[0]!, anchors[0]!], rect)).toEqual({ ok: false, code: 'range' });
    expect(anchorsInRect(new Array(MAX_SYMBOL_IDS + 1), rect)).toEqual({ ok: false, code: 'too-large' });
  });
});
