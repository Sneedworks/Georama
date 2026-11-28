// Card 2.2 (detail v3): the overlay's order and its one-flip contract, as pure code.
//
// D2 (owner): borders under symbols under labels, labelled an assumption until a Wonderdraft
// export settles it. D3 (owner): one framebuffer, one readback, one flip.
//
// Keeping the order and the flip here, as pure functions, means the GPU pass that follows has
// nothing to decide: it walks the steps in order and calls this flip exactly once.
import type { BoxRecord } from '../../core/boxes/record.ts';
import type { PlanLabel } from '../../core/labels/plan.ts';

/** The element kinds in draw order, bottom first. D2's assumption is this array. */
export const ELEMENT_ORDER = ['boxes', 'symbols', 'labels'] as const;
export type ElementKind = (typeof ELEMENT_ORDER)[number];

export interface OverlayInput {
  readonly boxes: readonly BoxRecord[];
  /** Empty until the pack is mounted and symbols are approved for this card (D4, deferred). */
  readonly symbols?: number;
  readonly labels: readonly PlanLabel[];
}

export interface OverlayStep {
  readonly kind: ElementKind;
  readonly count: number;
}

export interface OverlayPlan {
  readonly steps: readonly OverlayStep[];
  /** Kinds the map has but this build cannot draw yet; reported, never silently dropped. */
  readonly deferred: readonly ElementKind[];
  readonly total: number;
}

/**
 * The draw steps for one frame, in D2's order. A kind with no elements contributes no step, so
 * the GPU pass never issues an empty draw. Symbols are deferred while `symbols` is absent or 0:
 * D4 is approved for runtime pack reads, but this card cannot draw them until the pack is
 * reachable, and a viewer must say that rather than pretend the map has none.
 */
export function planOverlay(input: OverlayInput): OverlayPlan {
  const counts: Readonly<Record<ElementKind, number>> = {
    boxes: input.boxes.length,
    symbols: input.symbols ?? 0,
    labels: input.labels.length,
  };
  const steps: OverlayStep[] = [];
  const deferred: ElementKind[] = [];
  for (const kind of ELEMENT_ORDER) {
    const count = counts[kind];
    if (count > 0) steps.push({ kind, count });
    else if (kind === 'symbols') deferred.push(kind);
  }
  return { steps, deferred, total: steps.reduce((sum, step) => sum + step.count, 0) };
}

export type FlipVerdict =
  | { readonly ok: true; readonly rows: Uint8Array }
  | { readonly ok: false; readonly code: 'param' | 'length' };

/**
 * The single row reversal of the overlay pipeline. Readback is bottom-up and every later consumer
 * (canvas, PNG) is top-down, so this is applied exactly once, after the last element is drawn.
 *
 * The test asserts that applying it twice returns the original bytes: a second flip anywhere in
 * the pipeline is then a test failure rather than a mirrored map that looks plausible.
 */
export function flipOnce(rgba: Uint8Array, width: number, height: number): FlipVerdict {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    return { ok: false, code: 'param' };
  }
  if (!(rgba instanceof Uint8Array)) return { ok: false, code: 'param' };
  const stride = width * 4;
  if (rgba.length !== stride * height) return { ok: false, code: 'length' };
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) {
    out.set(rgba.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
  }
  return { ok: true, rows: out };
}

/**
 * The key a cached overlay layer is valid for. Dragging changes tx/ty every frame, so the cache
 * only saves work when nothing that affects the layer has changed — which is exactly the case a
 * still frame and a repeated save hit.
 *
 * Pure and total: a malformed view yields a key that never matches a real one, so a bad frame
 * redraws instead of showing a stale overlay.
 */
export function overlayKey(view: { readonly scale: number; readonly tx: number; readonly ty: number }, width: number, height: number): string {
  const finite = [view?.scale, view?.tx, view?.ty, width, height].every((value) => typeof value === 'number' && Number.isFinite(value));
  if (!finite) return 'invalid';
  return `${view.scale}|${view.tx}|${view.ty}|${width}x${height}`;
}

/**
 * The key a cached label layer is valid for: the view, the canvas, and how many labels the frame
 * carries. Labels are fixed for the lifetime of a renderer, so the count is enough to notice a
 * different set without hashing text.
 */
export function labelLayerKey(
  view: { readonly scale: number; readonly tx: number; readonly ty: number },
  width: number,
  height: number,
  labelCount: number,
): string {
  const base = overlayKey(view, width, height);
  if (base === 'invalid') return 'invalid';
  if (!Number.isSafeInteger(labelCount) || labelCount < 0) return 'invalid';
  return `${base}|labels:${labelCount}`;
}
