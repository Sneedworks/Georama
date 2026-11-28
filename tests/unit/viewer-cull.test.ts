// Card 2.2 (detail v3, D1): view-space streaming means drawing only what is on screen. These
// cases fix the culling contract before any GPU pass depends on it.
import { describe, expect, it } from 'vitest';
import {
  visibleMapRect,
  labelVisible,
  boxVisible,
  labelScreenAnchor,
} from '../../src/renderer/viewer/cull.ts';
import type { ViewState } from '../../src/renderer/render/view/viewport.ts';

const view = (scale: number, tx = 0, ty = 0): ViewState => ({ scale, tx, ty });

describe('visibleMapRect', () => {
  it('covers exactly what the canvas shows at 1:1', () => {
    const rect = visibleMapRect(view(1), 100, 50);
    expect(rect).toEqual({ ok: true, x0: 0, y0: 0, x1: 100, y1: 50 });
  });

  it('shrinks as the view zooms in and grows as it zooms out', () => {
    const zoomed = visibleMapRect(view(2), 100, 50);
    expect(zoomed).toEqual({ ok: true, x0: 0, y0: 0, x1: 50, y1: 25 });
    const out = visibleMapRect(view(0.5), 100, 50);
    expect(out).toEqual({ ok: true, x0: 0, y0: 0, x1: 200, y1: 100 });
  });

  it('moves with the translation', () => {
    // A positive ty moves the content up, so the visible band sits higher in map space.
    const rect = visibleMapRect(view(1, -10, -20), 100, 50);
    expect(rect).toEqual({ ok: true, x0: 10, y0: 20, x1: 110, y1: 70 });
  });

  it('refuses a zero canvas or a non-finite view instead of returning a wrong rectangle', () => {
    expect(visibleMapRect(view(1), 0, 50)).toEqual({ ok: false, code: 'param' });
    expect(visibleMapRect(view(Number.NaN), 100, 50)).toEqual({ ok: false, code: 'param' });
  });
});

describe('labelVisible', () => {
  const range = { ok: true as const, x0: 0, y0: 0, x1: 100, y1: 100 };

  it('keeps a label inside the range and drops one outside it', () => {
    expect(labelVisible({ anchor: { x: 50, y: 50 } }, range)).toBe(true);
    expect(labelVisible({ anchor: { x: 150, y: 50 } }, range)).toBe(false);
    expect(labelVisible({ anchor: { x: 50, y: -1 } }, range)).toBe(false);
  });

  it('keeps a label whose anchor is just outside, because its glyphs are not a point', () => {
    // margin is the half-diagonal of the label's box; the caller passes it from the font metrics.
    expect(labelVisible({ anchor: { x: 105, y: 50 } }, range, 10)).toBe(true);
    expect(labelVisible({ anchor: { x: 130, y: 50 } }, range, 10)).toBe(false);
  });
});

describe('boxVisible', () => {
  const range = { ok: true as const, x0: 0, y0: 0, x1: 100, y1: 100 };

  it('keeps a box that overlaps the range on any side', () => {
    expect(boxVisible({ x0: -20, y0: 10, x1: 10, y1: 20 }, range)).toBe(true);
    expect(boxVisible({ x0: 90, y0: 90, x1: 200, y1: 200 }, range)).toBe(true);
    expect(boxVisible({ x0: 20, y0: 20, x1: 30, y1: 30 }, range)).toBe(true);
  });

  it('drops a box entirely outside, including one that only touches an edge', () => {
    expect(boxVisible({ x0: 101, y0: 0, x1: 200, y1: 10 }, range)).toBe(false);
    expect(boxVisible({ x0: 0, y0: -50, x1: 10, y1: -1 }, range)).toBe(false);
    expect(boxVisible({ x0: 100, y0: 0, x1: 200, y1: 10 }, range)).toBe(false);
  });
});

describe('labelScreenAnchor', () => {
  it('is the inverse of the view transform', () => {
    const v = view(2, 15, 25);
    expect(labelScreenAnchor(v, { x: 10, y: 10 })).toEqual({ sx: 35, sy: 45 });
  });
});
