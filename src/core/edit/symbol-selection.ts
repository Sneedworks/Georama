// D2: portable anchor selection. No renderer, texture, or map-format dependency.
import type { Verdict } from './command.ts';

export const MAX_SYMBOL_IDS = 1_000_000;

export type SelectionMode = 'replace' | 'add' | 'subtract' | 'toggle';

export interface SymbolAnchor {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface SelectionRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export function isSymbolId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 0;
}

/** Inclusive, axis-aligned anchor test in map coordinates, independent of draw order. */
export function anchorsInRect(anchors: readonly SymbolAnchor[], rect: SelectionRect): Verdict<readonly number[]> {
  if (!Array.isArray(anchors) || !rect ||
      ![rect.x0, rect.y0, rect.x1, rect.y1].every(Number.isFinite)) {
    return { ok: false, code: 'range' };
  }
  if (anchors.length > MAX_SYMBOL_IDS) return { ok: false, code: 'too-large' };
  const left = Math.min(rect.x0, rect.x1);
  const right = Math.max(rect.x0, rect.x1);
  const top = Math.min(rect.y0, rect.y1);
  const bottom = Math.max(rect.y0, rect.y1);
  const seen = new Set<number>();
  const hits: number[] = [];
  for (const anchor of anchors) {
    if (!anchor || !isSymbolId(anchor.id) || seen.has(anchor.id) ||
        !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
      return { ok: false, code: 'range' };
    }
    seen.add(anchor.id);
    if (anchor.x >= left && anchor.x <= right && anchor.y >= top && anchor.y <= bottom) hits.push(anchor.id);
  }
  hits.sort((a, b) => a - b);
  return { ok: true, value: hits };
}
