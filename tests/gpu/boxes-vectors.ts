// Card 1.9b GPU case vectors (detail v2.3 Tests/GPU): invented values only, no map data.
import type { BoxRecord } from '../../src/core/boxes/record.ts';

export const BOXES_W = 8;
export const BOXES_H = 8;

export const BOX_IMAGE_W = 4;
export const BOX_IMAGE_H = 4;

/** Synthetic 4 x 4 RGBA8 bytes, alpha 1 only (the card 1.9 rule): a distinct colour per texel. */
export function boxImageBytes(): Uint8Array {
  const out = new Uint8Array(BOX_IMAGE_W * BOX_IMAGE_H * 4);
  for (let p = 0; p < BOX_IMAGE_W * BOX_IMAGE_H; p++) {
    out[p * 4] = (p * 64 + 32) % 256;
    out[p * 4 + 1] = (p * 32 + 64) % 256;
    out[p * 4 + 2] = (p * 16 + 128) % 256;
    out[p * 4 + 3] = 255;
  }
  return out;
}

export const BOX: BoxRecord = {
  margin: { left: 0, top: 0, right: BOXES_W, bottom: BOXES_H },
  patch: { left: 1, top: 1, right: 1, bottom: 1 },
  stretch: { horizontal: 2, vertical: 2 },
  drawCenter: true,
  visible: true,
  image: { width: BOX_IMAGE_W, height: BOX_IMAGE_H, format: 'RGBA8', data: boxImageBytes() },
};

// Prediction (detail Tests/Layout): one box lays out to nine patches.
export const EXPECT_BOX_PATCHES = 9;
