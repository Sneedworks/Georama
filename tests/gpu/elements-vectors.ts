// Card 1.9 GPU case vectors (detail v2 section 12.4): invented values only, no map data.
import type { ElementView } from '../../src/core/elements/grid.ts';
import type { WdGrid, WdScale } from '../../src/core/formats/wonderdraft-map.ts';

export const ELEMENT_W = 256;
export const ELEMENT_H = 192;

export const VIEW: ElementView = { scale: 1, offsetX: 0, offsetY: 0, width: ELEMENT_W, height: ELEMENT_H };

const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const WHITE = { r: 1, g: 1, b: 1, a: 1 };
const RED = { r: 1, g: 0, b: 0, a: 1 };

export const GRID: WdGrid = {
  pattern: 1,
  layer: 0,
  size: 64,
  lineWidth: 4,
  color: RED,
  offset: { x: 0, y: 0 },
};

export const SCALE: WdScale = {
  position: { x: 16, y: 160 },
  rotation: 0,
  colors: [BLACK, WHITE, RED],
  size: { x: 160, y: 8 },
  segments: 4,
  lineWidth: 6,
  segmentDistance: 100,
  numbersDisplay: 3,
  font: 'sans',
  fontSize: 10,
  outlineWidth: 1,
  fontColor: WHITE,
  outlineColor: BLACK,
  units: 'km',
};

// Predictions (detail 12.7): 9 grid rectangles, 4 scale rectangles, 5 scale labels.
export const EXPECT_GRID_RECTS = 9;
export const EXPECT_SCALE_RECTS = 4;
export const EXPECT_LABEL_IDS = ['scale-0', 'scale-1', 'scale-2', 'scale-3', 'scale-4'] as const;
