// Card 1.9b GPU cases (detail v2.3 Tests/GPU): the nine-patch case on a synthetic 4 x 4 RGBA8 image against
// the CPU reference, with alpha 1 only in v1, as the card 1.9 rule. Invented values only, no map data.
import type { BoxRecord } from '../../src/core/boxes/record.ts';
import { layoutBox } from '../../src/core/boxes/layout.ts';
import { drawBoxes } from '../../src/renderer/render/boxes/program.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { checkGl } from '../../src/renderer/render/gl/errors.ts';
import { freshCanvas, type GpuCase } from './index.ts';
import { BOX, BOXES_H, BOXES_W, EXPECT_BOX_PATCHES } from './boxes-vectors.ts';

function expectJson(actual: unknown, expected: unknown, message: string): void {
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(`${message}: expected ${want}, got ${got}`);
}

/**
 * The CPU reference for one nine-patch box. Box pixels are y-down from the
 * top, as laid out; the GPU draws the box top at the GL top rows and the raw
 * readback is bottom-up, so each box pixel (x, y) is written to readback row
 * height - 1 - y and the returned bytes are top-down (row 0 is the top row).
 * Each covered pixel (by centre) maps to one source texel, floored with the
 * same 0.001 bias the fragment uses and clamped to the slice. Alpha must be 1.
 */
export function rasterBoxes(boxes: readonly BoxRecord[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (const box of boxes) {
    if (box.visible === false) continue;
    const patches = box.drawCenter === false ? layoutBox(box).filter((_, i) => i !== 4) : layoutBox(box);
    const { width: imgW, data } = box.image;
    for (const patch of patches) {
      if (patch.src.x1 <= patch.src.x0 || patch.src.y1 <= patch.src.y0) continue;
      if (patch.dst.x1 <= patch.dst.x0 || patch.dst.y1 <= patch.dst.y0) continue;
      const x0 = Math.max(Math.floor(patch.dst.x0), 0);
      const x1 = Math.min(Math.ceil(patch.dst.x1), width);
      const y0 = Math.max(Math.floor(patch.dst.y0), 0);
      const y1 = Math.min(Math.ceil(patch.dst.y1), height);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const qx = x + 0.5;
          const qy = y + 0.5;
          if (qx < patch.dst.x0 || qx >= patch.dst.x1 || qy < patch.dst.y0 || qy >= patch.dst.y1) continue;
          const tx = (qx - patch.dst.x0) / (patch.dst.x1 - patch.dst.x0);
          const ty = (qy - patch.dst.y0) / (patch.dst.y1 - patch.dst.y0);
          let sx = Math.floor(patch.src.x0 + tx * (patch.src.x1 - patch.src.x0) + 0.001);
          let sy = Math.floor(patch.src.y0 + ty * (patch.src.y1 - patch.src.y0) + 0.001);
          sx = Math.min(Math.max(sx, Math.floor(patch.src.x0)), Math.ceil(patch.src.x1) - 1);
          sy = Math.min(Math.max(sy, Math.floor(patch.src.y0)), Math.ceil(patch.src.y1) - 1);
          const si = (sy * imgW + sx) * 4;
          if (data[si + 3] !== 255) throw new RangeError(`rasterBoxes: alpha must be 1 (got ${data[si + 3]})`);
          const di = ((height - 1 - y) * width + x) * 4;
          out[di] = data[si];
          out[di + 1] = data[si + 1];
          out[di + 2] = data[si + 2];
          out[di + 3] = 255;
        }
      }
    }
  }
  return out;
}

/** Every byte of the GPU readback equals the CPU reference over the same fixture box. */
function runBytes(): { detail: string } {
  const patches = layoutBox(BOX);
  expectJson(patches.length, EXPECT_BOX_PATCHES, 'boxes: patches');
  const context = createGlContext(freshCanvas());
  try {
    const gpu = drawBoxes(context.gl, [BOX], BOXES_W, BOXES_H);
    checkGl(context.gl, 'boxes: draw');
    const cpu = rasterBoxes([BOX], BOXES_W, BOXES_H);
    let mismatches = 0;
    let first = -1;
    for (let i = 0; i < cpu.length; i++) {
      if (gpu[i] !== cpu[i]) {
        mismatches++;
        if (first < 0) first = i;
      }
    }
    if (mismatches > 0) throw new Error(`boxes: ${mismatches} bytes differ from rasterBoxes, first at byte ${first}`);
    return { detail: JSON.stringify({ patches: patches.length, bytes: cpu.length, mismatches: 0 }) };
  } finally {
    context.dispose();
  }
}

/** Unconditional: runs in the standard GPU suite. */
export const boxesCases: readonly GpuCase[] = [
  { name: 'boxes: nine-patch bytes equal the CPU reference', run: runBytes },
];
