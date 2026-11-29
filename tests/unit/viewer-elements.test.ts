// Card 2.2 (detail v3, D1-D4): the adapters that turn a decoded map's elements into the
// inputs the existing label and box passes already take. Pure: no DOM, no GL, no I/O.
import { describe, expect, it } from 'vitest';
import { labelsFor, boxesFor, familyFor, boxRect, toViewSpaceBox } from '../../src/renderer/viewer/elements.ts';
import { FALLBACK_KEY } from '../../src/core/labels/fonts.ts';

type MapLike = { labels: unknown[]; boxes: unknown[] };

function label(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    position: { x: 120.5, y: 340.25 },
    rotation: 0,
    text: 'Harbour',
    font: 'res://fonts/Marko One.ttf',
    size: 22,
    color: [0.1, 0.2, 0.3, 1],
    outlineSize: 2,
    outlineColor: [0, 0, 0, 0.5],
    glowSize: 0,
    glowColor: [1, 1, 1, 0],
    align: 0,
    curve: 0,
    extraSpacingChar: 0,
    zIndex: 0,
    ...overrides,
  };
}

describe('labelsFor', () => {
  it('carries every field the plan needs across', () => {
    const out = labelsFor({ labels: [label({ rotation: 15, curve: 0.4, extraSpacingChar: 2 })], boxes: [] } as MapLike);
    expect(out.labels).toHaveLength(1);
    const planned = out.labels[0]!;
    expect(planned.text).toBe('Harbour');
    expect(planned.anchor).toEqual({ x: 120.5, y: 340.25 });
    expect(planned.rotation).toBe(15);
    expect(planned.size).toBe(22);
    expect(planned.curve).toBe(0.4);
    expect(planned.extraSpacingChar).toBe(2);
    expect(planned.outlineSize).toBe(2);
  });

  it('converts colours to the css form the label atlas expects', () => {
    const out = labelsFor({ labels: [label()], boxes: [] } as MapLike);
    const planned = out.labels[0]!;
    expect(planned.colour).toEqual([0.1, 0.2, 0.3, 1]);
    expect(planned.outlineColour).toBe('rgba(0, 0, 0, 0.5)');
  });

  it('maps a known family to its key and reports nothing', () => {
    const out = labelsFor({ labels: [label()], boxes: [] } as MapLike);
    expect(out.labels[0]!.familyKey).toBe('marko-one');
    expect(out.fallbackFonts).toBe(0);
  });

  it('falls back for an unknown family and counts it', () => {
    const out = labelsFor({ labels: [label({ font: 'res://fonts/Unknown.ttf' })], boxes: [] } as MapLike);
    expect(out.labels[0]!.familyKey).toBe(FALLBACK_KEY);
    expect(out.fallbackFonts).toBe(1);
  });

  it('never puts label text in the id', () => {
    const out = labelsFor({ labels: [label({ text: 'Secret Place' })], boxes: [] } as MapLike);
    expect(out.labels[0]!.id).not.toContain('Secret');
    expect(out.labels[0]!.id).not.toContain('Place');
  });

  it('skips a malformed label and counts it instead of throwing', () => {
    const out = labelsFor({ labels: [label(), label({ position: { x: Number.NaN, y: 0 } })], boxes: [] } as MapLike);
    expect(out.labels).toHaveLength(1);
    expect(out.refusedLabels).toBe(1);
  });

  it('orders labels by z_index, low first', () => {
    const out = labelsFor({
      labels: [label({ text: 'top', zIndex: 5 }), label({ text: 'bottom', zIndex: -2 }), label({ text: 'middle', zIndex: 0 })],
      boxes: [],
    } as MapLike);
    expect(out.labels.map((l) => l.text)).toEqual(['bottom', 'middle', 'top']);
  });

  it('keeps file order among equal z_index values', () => {
    const out = labelsFor({
      labels: [label({ text: 'first', zIndex: 1 }), label({ text: 'second', zIndex: 1 }), label({ text: 'third', zIndex: 1 })],
      boxes: [],
    } as MapLike);
    expect(out.labels.map((l) => l.text)).toEqual(['first', 'second', 'third']);
    // ids stay tied to the source index, so a stable sort is visible in them too.
    expect(out.labels.map((l) => l.id)).toEqual(['label-0', 'label-1', 'label-2']);
  });

  it('treats a missing or non-finite z_index as zero rather than dropping the label', () => {
    const out = labelsFor({
      labels: [label({ text: 'high', zIndex: 3 }), label({ text: 'unset', zIndex: undefined }), label({ text: 'nan', zIndex: Number.NaN })],
      boxes: [],
    } as MapLike);
    expect(out.labels.map((l) => l.text)).toEqual(['unset', 'nan', 'high']);
  });
});

describe('familyFor', () => {
  it('reads the family out of a res path', () => {
    expect(familyFor('res://fonts/Cinzel Decorative.ttf')).toEqual({ key: 'cinzel-decorative', reported: false });
  });

  it('handles underscores and a missing path', () => {
    expect(familyFor('res://fonts/East_Sea_Dokdo.ttf')).toEqual({ key: 'east-sea-dokdo', reported: false });
    expect(familyFor('')).toEqual({ key: FALLBACK_KEY, reported: true });
  });
});

describe('boxesFor', () => {
  it('returns an empty list for a map with no boxes', () => {
    const out = boxesFor({ labels: [], boxes: [] } as MapLike);
    expect(out.boxes).toEqual([]);
    expect(out.refusedBoxes).toBe(0);
  });

  it('refuses a malformed box with a count, never a throw', () => {
    const out = boxesFor({ labels: [], boxes: [{ not: 'a nine patch' }] } as MapLike);
    expect(out.boxes).toEqual([]);
    expect(out.refusedBoxes).toBe(1);
  });
});

describe('boxRect', () => {
  const record = (margin: Record<string, number>, visible = true) => ({ margin, visible }) as never;

  it('turns Godot margins into a y-up rect, flipping the vertical axis once', () => {
    // Margins are y-down from the map's top; the viewport is y-up from its bottom.
    const rect = boxRect(record({ left: 10, top: 20, right: 110, bottom: 70 }), 100);
    expect(rect).toEqual({ x0: 10, y0: 30, x1: 110, y1: 80 });
  });

  it('normalises an inverted margin', () => {
    const rect = boxRect(record({ left: 110, top: 70, right: 10, bottom: 20 }), 100);
    expect(rect).toEqual({ x0: 10, y0: 30, x1: 110, y1: 80 });
  });

  it('returns null for an invisible, degenerate or non-finite box', () => {
    expect(boxRect(record({ left: 10, top: 20, right: 110, bottom: 70 }, false), 100)).toBeNull();
    expect(boxRect(record({ left: 10, top: 20, right: 10, bottom: 70 }), 100)).toBeNull();
    expect(boxRect(record({ left: Number.NaN, top: 20, right: 110, bottom: 70 }), 100)).toBeNull();
  });
});

describe('toViewSpaceBox', () => {
  // Margins are y-down from the map's top; the pass draws in y-down window coordinates, so the
  // conversion is one flip through the map height, then the view transform.
  const record = {
    margin: { left: 10, top: 20, right: 110, bottom: 70 },
    patch: { left: 4, top: 4, right: 4, bottom: 4 },
    stretch: { horizontal: 1, vertical: 1 },
    drawCenter: true,
    visible: true,
    image: { width: 8, height: 8, format: 'RGBA8', data: new Uint8Array(256) },
  } as never;

  it('leaves a box at 1:1 with no translation where it started', () => {
    const out = toViewSpaceBox(record, { scale: 1, tx: 0, ty: 0 }, 100, 100);
    expect(out).not.toBeNull();
    expect(out!.margin).toEqual({ left: 10, top: 20, right: 110, bottom: 70 });
  });

  it('scales and translates the horizontal edges', () => {
    const out = toViewSpaceBox(record, { scale: 2, tx: 5, ty: 0 }, 100, 100);
    expect(out!.margin.left).toBe(25);
    expect(out!.margin.right).toBe(225);
  });

  it('flips the vertical edges through the map and the canvas', () => {
    const out = toViewSpaceBox(record, { scale: 1, tx: 0, ty: 0 }, 100, 100);
    expect(out!.margin.top).toBe(20);
    expect(out!.margin.bottom).toBe(70);
    const moved = toViewSpaceBox(record, { scale: 1, tx: 0, ty: 10 }, 100, 100);
    // +ty raises the view in y-up space, so a y-down screen coordinate falls.
    expect(moved!.margin.top).toBe(10);
  });

  it('scales the patch insets so the border does not get thinner as you zoom in', () => {
    const out = toViewSpaceBox(record, { scale: 3, tx: 0, ty: 0 }, 100, 100);
    expect(out!.patch.left).toBe(12);
  });

  it('leaves top above bottom, so the layout never sees a non-positive rect', () => {
    // The y flip reverses the order of the two edges; the record must still describe a rect.
    const out = toViewSpaceBox(record, { scale: 0.5, tx: 3, ty: 4 }, 240, 200);
    expect(out).not.toBeNull();
    expect(out!.margin.top).toBeLessThan(out!.margin.bottom);
    expect(out!.margin.left).toBeLessThan(out!.margin.right);
  });

  it('keeps patch insets whole numbers, because the layout refuses fractions', () => {
    // A real fit scale is fractional (<redacted> -> 1440 is about 0.18), which would make a 2 px inset 0.36.
    const out = toViewSpaceBox(record, { scale: 0.18, tx: 0, ty: 0 }, 240, 200);
    expect(out).not.toBeNull();
    for (const inset of [out!.patch.left, out!.patch.top, out!.patch.right, out!.patch.bottom]) {
      expect(Number.isInteger(inset)).toBe(true);
      expect(inset).toBeGreaterThanOrEqual(0);
    }
  });

  it('returns null for a bad view or map height instead of a wrong rectangle', () => {
    expect(toViewSpaceBox(record, { scale: 0, tx: 0, ty: 0 }, 100, 100)).toBeNull();
    expect(toViewSpaceBox(record, { scale: 1, tx: 0, ty: 0 }, 0, 100)).toBeNull();
  });
});
