import { describe, expect, it } from 'vitest';
import { fitFor, panFromDrag, toViewportY, zoomFromWheel } from '../../src/renderer/viewer/view.ts';

// Card 2.1 (detail v1.2, D3 answered): the shell's view wrapper.
// The app speaks DOM coordinates (y down, origin at the canvas top).
// The renderer speaks viewport coordinates (y up, origin at the framebuffer bottom).
// This module is the one place that converts, so the conversion is testable on its own.

describe('toViewportY', () => {
  it('flips a DOM y into the viewport convention', () => {
    expect(toViewportY(0, 600)).toBe(600);
    expect(toViewportY(600, 600)).toBe(0);
    expect(toViewportY(300, 600)).toBe(300);
  });
});

describe('fitFor', () => {
  it('fits a wide map into a smaller canvas and centres it', () => {
    const fit = fitFor(1000, 500, 800, 600);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(fit.view.scale).toBeCloseTo(0.8, 10);
    expect(fit.view.tx).toBeCloseTo(0, 10);
    expect(fit.view.ty).toBeCloseTo(100, 10);
  });

  it('refuses non-positive dimensions instead of throwing', () => {
    expect(fitFor(0, 500, 800, 600).ok).toBe(false);
  });
});

describe('panFromDrag', () => {
  it('moves the map with the pointer: right stays positive, down becomes negative in viewport y', () => {
    const fit = fitFor(1000, 500, 800, 600);
    if (!fit.ok) throw new Error('fit failed');
    const moved = panFromDrag(fit.view, 10, 20);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.view.tx).toBeCloseTo(fit.view.tx + 10, 10);
    expect(moved.view.ty).toBeCloseTo(fit.view.ty - 20, 10);
    expect(moved.view.scale).toBe(fit.view.scale);
  });

  it('leaves the view untouched on a refused delta', () => {
    const fit = fitFor(1000, 500, 800, 600);
    if (!fit.ok) throw new Error('fit failed');
    const moved = panFromDrag(fit.view, Number.NaN, 0);
    expect(moved.ok).toBe(false);
  });
});

describe('zoomFromWheel', () => {
  it('keeps the point under the cursor fixed, expressed in DOM coordinates', () => {
    const fit = fitFor(1000, 500, 800, 600);
    if (!fit.ok) throw new Error('fit failed');
    const canvasH = 600;
    const sxDom = 400;
    const syDom = 150;
    const zoomed = zoomFromWheel(fit.view, 2, sxDom, syDom, canvasH);
    expect(zoomed.ok).toBe(true);
    if (!zoomed.ok) return;
    // Same anchor, both views measured in the same (viewport) space.
    const y = toViewportY(syDom, canvasH);
    const beforeX = (sxDom - fit.view.tx) / fit.view.scale;
    const beforeY = (y - fit.view.ty) / fit.view.scale;
    const afterX = (sxDom - zoomed.view.tx) / zoomed.view.scale;
    const afterY = (y - zoomed.view.ty) / zoomed.view.scale;
    expect(afterX).toBeCloseTo(beforeX, 6);
    expect(afterY).toBeCloseTo(beforeY, 6);
    expect(zoomed.view.scale).toBeCloseTo(fit.view.scale * 2, 10);
  });

  it('refuses a zoom that would leave the scale limits', () => {
    const fit = fitFor(1000, 500, 800, 600);
    if (!fit.ok) throw new Error('fit failed');
    expect(zoomFromWheel(fit.view, 1e9, 400, 300, 600).ok).toBe(false);
  });
});
