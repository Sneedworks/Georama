// Card 2.2 (detail v3, D1): what the GPU pass actually draws. Culling, screen anchors and a
// label size in device pixels, computed once per frame in pure code so the pass only issues draws.
import { describe, expect, it } from 'vitest';
import { buildDrawList, toScreenLabel } from '../../src/renderer/viewer/drawlist.ts';
import type { ViewState } from '../../src/renderer/render/view/viewport.ts';

const view = (scale: number, tx = 0, ty = 0): ViewState => ({ scale, tx, ty });

function label(id: string, x: number, y: number, size = 16) {
  return {
    id,
    text: 'x',
    anchor: { x, y },
    rotation: 0,
    size,
    curve: 0,
    extraSpacingChar: 0,
    familyKey: 'marko-one',
    outlineSize: 0,
    outlineColour: 'rgba(0, 0, 0, 1)',
    colour: [0, 0, 0, 1] as const,
  };
}


/** The successful path, narrowed once so the cases read as facts rather than casts. */
function okList(input: Parameters<typeof buildDrawList>[0]) {
  const list = buildDrawList(input);
  if (!list.ok) throw new Error(`expected a draw list, got ${list.code}`);
  return list;
}

describe('buildDrawList', () => {
  it('keeps what the canvas can see and counts what it cannot', () => {
    const list = okList({
      labels: [label('in', 50, 50), label('out', 900, 900)],
      boxes: [{ x0: -5, y0: -5, x1: 10, y1: 10 }, { x0: 500, y0: 500, x1: 600, y1: 600 }],
      view: view(1),
      width: 200,
      height: 200,
      mapH: 200,
    });
    expect(list.labels.map((l) => l.id)).toEqual(['in']);
    expect(list.boxes).toHaveLength(1);
    expect(list.culledLabels).toBe(1);
    expect(list.culledBoxes).toBe(1);
  });

  it('converts an anchor to viewport space through the view transform', () => {
    const list = okList({
      labels: [label('a', 10, 20)],
      boxes: [],
      view: view(2, 5, 7),
      width: 400,
      height: 400,
      mapH: 400,
    });
    expect(list.labels[0]).toMatchObject({ sx: 25, sy: 47 });
  });

  it('scales a label size into device pixels so text stays crisp when zoomed in', () => {
    const zoomed = okList({ labels: [label('a', 0, 0, 12)], boxes: [], view: view(3), width: 100, height: 100, mapH: 100 });
    expect(zoomed.labels[0]!.sizePx).toBe(36);
    const far = okList({ labels: [label('a', 0, 0, 12)], boxes: [], view: view(0.25), width: 100, height: 100, mapH: 100 });
    expect(far.labels[0]!.sizePx).toBe(3);
  });

  it('never emits a zero or absurd pixel size', () => {
    const tiny = okList({ labels: [label('a', 0, 0, 0.1)], boxes: [], view: view(0.5), width: 100, height: 100, mapH: 100 });
    expect(tiny.labels[0]!.sizePx).toBe(1);
    const huge = okList({ labels: [label('a', 0, 0, 4000)], boxes: [], view: view(8), width: 100, height: 100, mapH: 100 });
    expect(huge.labels[0]!.sizePx).toBe(4096);
  });

  it('preserves the given order, so the caller decides z', () => {
    const list = okList({
      labels: [label('first', 10, 10), label('second', 20, 20)],
      boxes: [],
      view: view(1),
      width: 200,
      height: 200,
      mapH: 200,
    });
    expect(list.labels.map((l) => l.id)).toEqual(['first', 'second']);
  });

  it('refuses a bad canvas or view with a code instead of a wrong list', () => {
    expect(buildDrawList({ labels: [], boxes: [], view: view(0), width: 100, height: 100, mapH: 100 })).toEqual({ ok: false, code: 'param' });
    expect(buildDrawList({ labels: [], boxes: [], view: view(1), width: 0, height: 100, mapH: 100 })).toEqual({ ok: false, code: 'param' });
  });
});

describe('box screen rects', () => {
  it('converts a border rect into viewport pixels', () => {
    const list = okList({
      labels: [],
      boxes: [{ x0: 10, y0: 20, x1: 60, y1: 70 }],
      view: view(2, 5, 7),
      width: 400,
      height: 400,
      mapH: 400,
    });
    // sx = x0*scale + tx, sy = y0*scale + ty; sizes scale the same way.
    expect(list.boxes[0]).toMatchObject({ sx: 25, sy: 47, sw: 100, sh: 100 });
  });

  it('keeps the source rect, so the pass can sample the nine patch', () => {
    const list = okList({
      labels: [],
      boxes: [{ x0: 0, y0: 0, x1: 10, y1: 10 }],
      view: view(1),
      width: 100,
      height: 100,
      mapH: 100,
    });
    expect(list.boxes[0]!.rect).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
  });
});

describe('toScreenLabel', () => {
  it('puts the anchor in screen pixels with y down, and the size in device pixels', () => {
    // anchor (1000,1000), scale 0.18, ty 49.5, canvas 819: sx 180, sy_up 229.5, y_down 589.5.
    const out = toScreenLabel(label('a', 1000, 1000, 200), { scale: 0.18, tx: 0, ty: 49.5 }, 819);
    expect(out.anchor.x).toBeCloseTo(180, 6);
    expect(out.anchor.y).toBeCloseTo(589.5, 6);
    expect(out.size).toBe(36);
  });

  it('keeps every other field, so the pass sees the same label', () => {
    const plan = label('keep', 10, 10, 16);
    const out = toScreenLabel(plan, { scale: 1, tx: 0, ty: 0 }, 100);
    expect(out.id).toBe(plan.id);
    expect(out.text).toBe(plan.text);
    expect(out.colour).toEqual(plan.colour);
  });
});
