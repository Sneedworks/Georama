// Card 2.2 (detail v3, D1): the per-frame draw list. Culling, screen anchors and a label size in
// device pixels, all computed in pure code so the GPU pass only issues draws.
//
// Culling here is deliberately generous: a label's margin is its size times its character count,
// which over-includes rather than under-includes. A draw the GPU then clips away costs a quad; a
// label clipped before it could draw would be a missing word on the map.

import type { PlanLabel } from '../../core/labels/plan.ts';
import type { ViewState } from '../render/view/viewport.ts';
import { boxVisible, labelScreenAnchor, labelVisible, visibleMapRect, type MapRect } from './cull.ts';

export interface LabelDraw {
  readonly id: string;
  readonly sx: number;
  readonly sy: number;
  readonly sizePx: number;
  readonly rotation: number;
  readonly plan: PlanLabel;
}

export interface BoxDraw {
  /** Top-left of the border on screen, in viewport pixels (y up). */
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  /** The map-space rect it came from, so the pass can sample and clip. */
  readonly rect: MapRect;
}

export interface DrawListInput {
  readonly labels: readonly PlanLabel[];
  readonly boxes: readonly MapRect[];
  readonly view: ViewState;
  readonly width: number;
  readonly height: number;
  readonly mapH: number;
}

export type DrawList =
  | {
      readonly ok: true;
      readonly labels: readonly LabelDraw[];
      readonly boxes: readonly BoxDraw[];
      readonly culledLabels: number;
      readonly culledBoxes: number;
    }
  | { readonly ok: false; readonly code: 'param' };

export const MIN_LABEL_PX = 1;
export const MAX_LABEL_PX = 4096;

/** A label's px size for this view, clamped so the atlas never rasterises a zero or absurd glyph. */
export function labelSizePx(size: number, scale: number): number {
  const raw = Math.round(size * scale);
  if (!Number.isFinite(raw)) return MIN_LABEL_PX;
  return Math.min(MAX_LABEL_PX, Math.max(MIN_LABEL_PX, raw));
}

/** What this frame draws, in the order it was given. */
export function buildDrawList(input: DrawListInput): DrawList {
  const { view, width, height } = input;
  if (!Number.isFinite(input.mapH) || input.mapH <= 0) return { ok: false, code: 'param' };
  if (!Number.isFinite(view?.scale) || view.scale <= 0 || !Number.isFinite(view.tx) || !Number.isFinite(view.ty)) {
    return { ok: false, code: 'param' };
  }
  const range = visibleMapRect(view, width, height);
  if (!range.ok) return { ok: false, code: 'param' };

  const labels: LabelDraw[] = [];
  let culledLabels = 0;
  for (const plan of input.labels) {
    // Conservative over-inclusion: characters are never wider than the label's size.
    const margin = plan.size * Math.max(1, plan.text.length);
    if (!labelVisible(plan, range, margin)) {
      culledLabels += 1;
      continue;
    }
    const { sx, sy } = labelScreenAnchor(view, plan.anchor);
    labels.push({ id: plan.id, sx, sy, sizePx: labelSizePx(plan.size, view.scale), rotation: plan.rotation, plan });
  }

  const boxes: BoxDraw[] = [];
  let culledBoxes = 0;
  for (const rect of input.boxes) {
    if (!boxVisible(rect, range)) {
      culledBoxes += 1;
      continue;
    }
    boxes.push({
      sx: rect.x0 * view.scale + view.tx,
      sy: rect.y0 * view.scale + view.ty,
      sw: (rect.x1 - rect.x0) * view.scale,
      sh: (rect.y1 - rect.y0) * view.scale,
      rect,
    });
  }

  return { ok: true, labels, boxes, culledLabels, culledBoxes };
}

/**
 * A label rewritten for the label pass: anchor in screen pixels with y down (the pass's
 * convention), size in device pixels. The pass lays text out at page scale and knows nothing of
 * the view, so this is the only place a label's position is converted.
 */
export function toScreenLabel(plan: PlanLabel, view: ViewState, canvasH: number): PlanLabel {
  const { sx, sy } = labelScreenAnchor(view, plan.anchor);
  return { ...plan, anchor: { x: sx, y: canvasH - sy }, size: labelSizePx(plan.size, view.scale) };
}
