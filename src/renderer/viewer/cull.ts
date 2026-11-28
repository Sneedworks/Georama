// Card 2.2 (detail v3, D1): view-space streaming draws only what is on screen, so the pass needs
// to know which elements the current view can see. Pure: no DOM, no GL, no allocation per call.
//
// The transform is the one the compositor uses: screen = map * scale + translation, both axes in
// the viewport's y-up space. `labelScreenAnchor` and `visibleMapRect` are inverses of each other,
// and the tests assert that rather than trusting the comment.

import type { ViewState } from '../render/view/viewport.ts';

export interface MapRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export type RectVerdict =
  | { readonly ok: true; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
  | { readonly ok: false; readonly code: 'param' };

function viewValid(view: ViewState): boolean {
  return typeof view === 'object'
    && view !== null
    && Number.isFinite(view.scale)
    && view.scale > 0
    && Number.isFinite(view.tx)
    && Number.isFinite(view.ty);
}

/** The map-space band the canvas shows, in y-up viewport coordinates. */
export function visibleMapRect(view: ViewState, width: number, height: number): RectVerdict {
  if (!viewValid(view)) return { ok: false, code: 'param' };
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    return { ok: false, code: 'param' };
  }
  return {
    ok: true,
    x0: (0 - view.tx) / view.scale,
    y0: (0 - view.ty) / view.scale,
    x1: (width - view.tx) / view.scale,
    y1: (height - view.ty) / view.scale,
  };
}

/** Where a label's anchor lands on screen. */
export function labelScreenAnchor(view: ViewState, anchor: { readonly x: number; readonly y: number }): { sx: number; sy: number } {
  return { sx: anchor.x * view.scale + view.tx, sy: anchor.y * view.scale + view.ty };
}

/**
 * Whether a label can contribute a pixel. `margin` is the half-diagonal of its box in map units,
 * so a label whose anchor is just outside the canvas still draws when its glyphs reach in.
 */
export function labelVisible(
  label: { readonly anchor: { readonly x: number; readonly y: number } },
  range: MapRect,
  margin = 0,
): boolean {
  const { x, y } = label.anchor;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(margin) || margin < 0) return false;
  return x >= range.x0 - margin && x <= range.x1 + margin
    && y >= range.y0 - margin && y <= range.y1 + margin;
}

/** Whether a border rectangle overlaps the visible band. Touching an edge draws no pixel. */
export function boxVisible(box: MapRect, range: MapRect): boolean {
  const finite = [box.x0, box.y0, box.x1, box.y1].every((v) => Number.isFinite(v));
  if (!finite) return false;
  return box.x0 < range.x1 && box.x1 > range.x0 && box.y0 < range.y1 && box.y1 > range.y0;
}
