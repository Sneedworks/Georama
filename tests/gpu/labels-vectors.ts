// Card 1.8f GPU case vectors (detail v20 section 3): invented labels only, no map data.
import type { PlanLabel } from '../../src/core/labels/plan.ts';

export const LABEL_W = 512;
export const LABEL_H = 640;

const WHITE: readonly [number, number, number, number] = [1, 1, 1, 1];

const base = (id: string, over: Partial<PlanLabel>): PlanLabel => ({
  id,
  text: '',
  anchor: { x: 0, y: 0 },
  rotation: 0,
  size: 40,
  curve: 0,
  extraSpacingChar: 0,
  familyKey: 'sans',
  outlineSize: 0,
  outlineColour: 'rgba(0, 0, 0, 1)',
  colour: WHITE,
  ...over,
});

export const LABEL_A = base('A', { text: 'ABC', anchor: { x: 200, y: 120 } });
// A line feed (joined to one space), a curve and an outline: the green outline is what the case looks for.
export const LABEL_B = base('B', {
  text: 'Line\nTwo',
  size: 32,
  anchor: { x: 200, y: 260 },
  curve: 0.3,
  outlineSize: 2,
  outlineColour: 'rgba(0, 255, 0, 1)',
});
// Oversize at 2000 px: each W advance is far wider than the 1024-pixel page, so C is dropped whole.
export const LABEL_C = base('C', { text: 'WWWW', size: 2000, anchor: { x: 200, y: 400 } });
export const LABEL_D = base('D', { text: 'D', anchor: { x: 200, y: 520 } });

// Detail v20 section 3: the four frames.
export const FRAMES = {
  F1: [LABEL_A, LABEL_B, LABEL_C],
  F2: [LABEL_A, LABEL_B, LABEL_C],
  F3: [LABEL_A, LABEL_B, LABEL_C, LABEL_D],
  F4: [LABEL_A, LABEL_B, LABEL_D],
} as const;
