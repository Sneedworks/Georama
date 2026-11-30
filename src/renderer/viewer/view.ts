// Card 2.1 (detail v1.2): the shell's single conversion point between DOM coordinates
// (y down, origin at the canvas top) and viewport coordinates (y up, origin at the
// framebuffer bottom), plus thin wrappers over the merged viewport module.
// No rendering here; no DOM here; every function is pure so the conversion is testable.

import { fitView, panBy, zoomAt, type ViewState } from '../render/view/viewport.ts';

export type ViewOk = { ok: true; view: ViewState };
export type ViewErr = { ok: false; code: 'INPUT' | 'LIMIT' };
export type ViewVerdict = ViewOk | ViewErr;

/** DOM y to viewport y. The only place the two conventions meet. */
export function toViewportY(syDom: number, canvasHeight: number): number {
  return canvasHeight - syDom;
}

/** The initial view: fit the whole map inside the canvas and centre it. */
export function fitFor(mapW: number, mapH: number, viewW: number, viewH: number): ViewVerdict {
  const fit = fitView(mapW, mapH, viewW, viewH);
  return fit.ok ? { ok: true, view: fit.view } : { ok: false, code: fit.code };
}

/**
 * A pointer drag. The map follows the pointer: a rightward drag moves the map right
 * (tx grows), a downward drag moves it down, which in the viewport's y-up space means
 * ty falls. `panBy` adds its delta, so the vertical delta is negated here.
 */
export function panFromDrag(view: ViewState, dxDom: number, dyDom: number): ViewVerdict {
  const panned = panBy(view, dxDom, -dyDom);
  return panned.ok ? { ok: true, view: panned.view } : { ok: false, code: panned.code };
}

/** A wheel zoom that keeps the point under the cursor fixed on screen. */
export function zoomFromWheel(
  view: ViewState,
  factor: number,
  sxDom: number,
  syDom: number,
  canvasHeight: number,
): ViewVerdict {
  const zoomed = zoomAt(view, factor, sxDom, toViewportY(syDom, canvasHeight));
  return zoomed.ok ? { ok: true, view: zoomed.view } : { ok: false, code: zoomed.code };
}
