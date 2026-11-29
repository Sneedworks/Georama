// Card 2.7, detail v3.21 (D6): item spans and splices on a Wonderdraft points text.
// Core code: no DOM and no Node APIs. Inputs are texts that parsePoints has accepted, so each
// 'Vector2' keyword starts one item and the first ')' after it closes that item.
import { formatPoints } from '../formats/wonderdraft-points.ts';

export interface ItemSpan {
  readonly start: number;
  readonly end: number;
}

const KEYWORD = 'Vector2';

// The span of each item, end exclusive: from the keyword to just after its closing ')'.
export function itemSpans(text: string): ItemSpan[] {
  const spans: ItemSpan[] = [];
  let at = text.indexOf(KEYWORD);
  while (at !== -1) {
    const close = text.indexOf(')', at);
    if (close === -1) break;
    spans.push({ start: at, end: close + 1 });
    at = text.indexOf(KEYWORD, close + 1);
  }
  return spans;
}

// The item text for one point, e.g. 'Vector2( 1, 2 )'. Throws WdPointsError if the pair has no formatPoints form.
export function pointsTextOfOne(x: number, y: number): string {
  return formatPoints(Float32Array.of(x, y)).slice(2, -2);
}

// Move item k: only that item's span is replaced.
export function spliceMove(text: string, k: number, x: number, y: number): string {
  const span = itemSpans(text)[k];
  return text.slice(0, span.start) + pointsTextOfOne(x, y) + text.slice(span.end);
}

// Insert at k. Before item k when k < n; after item n - 1 when k = n >= 1; into an empty list,
// after '[' and one whitespace character when present.
export function spliceInsert(text: string, k: number, x: number, y: number): string {
  const item = pointsTextOfOne(x, y);
  const spans = itemSpans(text);
  const n = spans.length;
  if (n === 0) {
    const open = text.indexOf('[');
    const next = text.charAt(open + 1);
    const cut = open + (next === ' ' || next === '\t' || next === '\r' || next === '\n' ? 2 : 1);
    return text.slice(0, cut) + item + text.slice(cut);
  }
  if (k < n) return text.slice(0, spans[k].start) + item + ', ' + text.slice(spans[k].start);
  return text.slice(0, spans[n - 1].end) + ', ' + item + text.slice(spans[n - 1].end);
}

// Remove item k with one comma: the span up to the next item when k < n - 1; otherwise the comma
// and space before the last item. Requires n >= 2 (the caller enforces the two-point floor).
export function spliceRemove(text: string, k: number): string {
  const spans = itemSpans(text);
  const n = spans.length;
  if (k < n - 1) return text.slice(0, spans[k].start) + text.slice(spans[k + 1].start);
  return text.slice(0, spans[n - 2].end) + text.slice(spans[n - 1].end);
}
