// Card 2.2 (detail v3): the overlay order and the one-flip contract.
import { describe, expect, it } from 'vitest';
import { ELEMENT_ORDER, flipOnce, labelLayerKey, overlayKey, planOverlay } from '../../src/renderer/viewer/overlay.ts';

function label(id: string) {
  return {
    id,
    text: 'x',
    anchor: { x: 0, y: 0 },
    rotation: 0,
    size: 12,
    curve: 0,
    extraSpacingChar: 0,
    familyKey: 'marko-one',
    outlineSize: 0,
    outlineColour: 'rgba(0, 0, 0, 1)',
    colour: [0, 0, 0, 1] as const,
  };
}

// A box is opaque to these tests: the plan only counts them.
const box = {} as never;

describe('planOverlay', () => {
  it('draws borders under symbols under labels (D2)', () => {
    const plan = planOverlay({ boxes: [box, box], symbols: 3, labels: [label('a')] });
    expect(plan.steps.map((step) => step.kind)).toEqual(['boxes', 'symbols', 'labels']);
    expect(plan.steps.map((step) => step.count)).toEqual([2, 3, 1]);
    expect(plan.total).toBe(6);
  });

  it('keeps the declared order in one place', () => {
    expect(ELEMENT_ORDER).toEqual(['boxes', 'symbols', 'labels']);
  });

  it('omits a kind with no elements instead of issuing an empty draw', () => {
    const plan = planOverlay({ boxes: [], symbols: 0, labels: [label('a')] });
    expect(plan.steps.map((step) => step.kind)).toEqual(['labels']);
    expect(plan.total).toBe(1);
  });

  it('reports symbols as deferred rather than as absent', () => {
    const plan = planOverlay({ boxes: [], labels: [] });
    expect(plan.deferred).toEqual(['symbols']);
    expect(plan.steps).toEqual([]);
    expect(plan.total).toBe(0);
  });

  it('stops deferring symbols once they can be drawn', () => {
    const plan = planOverlay({ boxes: [], symbols: 1, labels: [] });
    expect(plan.deferred).toEqual([]);
    expect(plan.steps).toEqual([{ kind: 'symbols', count: 1 }]);
  });
});

describe('flipOnce', () => {
  const width = 2;
  const height = 3;
  const image = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      image[(y * width + x) * 4] = y; // red channel carries the row number
    }
  }

  it('reverses the rows', () => {
    const out = flipOnce(image, width, height);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    for (let y = 0; y < height; y += 1) {
      expect(out.rows[y * width * 4]).toBe(height - 1 - y);
    }
  });

  it('returns the original when applied twice, so a second flip anywhere fails here', () => {
    const once = flipOnce(image, width, height);
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    const twice = flipOnce(once.rows, width, height);
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(Array.from(twice.rows)).toEqual(Array.from(image));
  });

  it('refuses bad dimensions and a wrong length with codes, never a throw', () => {
    expect(flipOnce(image, 0, height)).toEqual({ ok: false, code: 'param' });
    expect(flipOnce(image, 2.5, height)).toEqual({ ok: false, code: 'param' });
    expect(flipOnce(new Uint8Array(3), width, height)).toEqual({ ok: false, code: 'length' });
  });
});

describe('overlayKey', () => {
  const view = (scale: number, tx = 0, ty = 0) => ({ scale, tx, ty });

  it('changes when the view or the canvas changes', () => {
    const base = overlayKey(view(1, 2, 3), 100, 50);
    expect(base).not.toBe(overlayKey(view(1, 2, 4), 100, 50));
    expect(base).not.toBe(overlayKey(view(2, 2, 3), 100, 50));
    expect(base).not.toBe(overlayKey(view(1, 2, 3), 101, 50));
  });

  it('is stable for the same frame, which is what makes a cache hit possible', () => {
    expect(overlayKey(view(1, 2, 3), 100, 50)).toBe(overlayKey(view(1, 2, 3), 100, 50));
  });

  it('never returns a real key for a malformed view', () => {
    expect(overlayKey(view(Number.NaN), 100, 50)).toBe('invalid');
    expect(overlayKey(null as never, 100, 50)).toBe('invalid');
    expect(overlayKey(view(1), Number.POSITIVE_INFINITY, 50)).toBe('invalid');
  });
});

describe('labelLayerKey', () => {
  const view = { scale: 1, tx: 0, ty: 0 };

  it('changes with the label count, so a different set redraws', () => {
    expect(labelLayerKey(view, 100, 50, 3)).not.toBe(labelLayerKey(view, 100, 50, 4));
  });

  it('inherits the view and canvas behaviour of the border key', () => {
    expect(labelLayerKey(view, 100, 50, 2)).not.toBe(labelLayerKey({ ...view, tx: 5 }, 100, 50, 2));
    expect(labelLayerKey(view, 100, 50, 2)).not.toBe(labelLayerKey(view, 101, 50, 2));
  });

  it('is stable for the same frame', () => {
    expect(labelLayerKey(view, 100, 50, 2)).toBe(labelLayerKey(view, 100, 50, 2));
  });

  it('never returns a real key for a malformed input', () => {
    expect(labelLayerKey(view, 100, 50, -1)).toBe('invalid');
    expect(labelLayerKey(view, 100, 50, 2.5)).toBe('invalid');
    expect(labelLayerKey({ scale: Number.NaN, tx: 0, ty: 0 }, 100, 50, 2)).toBe('invalid');
  });
});
