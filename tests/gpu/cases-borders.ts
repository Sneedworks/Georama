// Card 1.7: the GPU case for the borders layer. For every outline set in borders-vectors.ts it checks two things.
// (1) The index table the GPU reads. The identity-coded style of card 1.6 (texel (u, v) = (32u, 32v, 0, 255)) under a
//     white colour returns each style byte unchanged, so the GPU output shows the uploaded indices (as cases-paths.ts).
// (2) The GPU layer bytes equal borderLayerReference byte for byte, with the real style and colour.
import { borderIndexTable, borderLayerReference } from '../../src/core/borders/outline.ts';
import type { PathIndexTable, PathStyle } from '../../src/core/paths/textured.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { borderLayerGpu } from '../../src/renderer/render/borders/program.ts';
import { freshCanvas, type GpuCase } from './index.ts';
import { borderVectorSets, borderVectorStyle } from './borders-vectors.ts';

const COLOUR: readonly [number, number, number, number] = [200, 120, 40, 255];
const WHITE: readonly [number, number, number, number] = [255, 255, 255, 255];
const SENTINEL = 65535;

function onFreshGl(action: (gl: WebGL2RenderingContext) => void): () => void {
  return () => {
    const canvas = freshCanvas();
    const context = createGlContext(canvas);
    try {
      action(context.gl);
    } finally {
      context.dispose();
    }
  };
}

// The identity style of cases-paths.ts, written out again here (that file's helpers are not exported).
function identityStyle(): PathStyle {
  const bytes = new Uint8Array(8 * 8 * 4);
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      const k = (v * 8 + u) * 4;
      bytes[k] = 32 * u;
      bytes[k + 1] = 32 * v;
      bytes[k + 2] = 0;
      bytes[k + 3] = 255;
    }
  }
  return { width: 8, height: 8, bytes };
}

// What the identity run must show for this table: 32 uIdx, 32 vIdx and alpha 255 when covered; zeros otherwise.
function expectedIndexView(table: PathIndexTable): Uint8Array {
  const count = table.gridWidth * table.gridHeight;
  const out = new Uint8Array(count * 4);
  for (let p = 0; p < count; p++) {
    const u = table.index[2 * p];
    if (u === SENTINEL) continue;
    out[4 * p] = 32 * u;
    out[4 * p + 1] = 32 * table.index[2 * p + 1];
    out[4 * p + 3] = 255;
  }
  return out;
}

function assertBytesEqual(got: Uint8Array, want: Uint8Array, label: string): void {
  if (got.length !== want.length) {
    throw new Error(`${label}: length expected ${want.length}, got ${got.length}`);
  }
  let mismatches = 0;
  let first = -1;
  for (let i = 0; i < want.length; i++) {
    if (got[i] !== want[i]) {
      mismatches++;
      if (first < 0) first = i;
    }
  }
  if (mismatches > 0) {
    throw new Error(`${label}: ${mismatches} mismatched bytes; first at ${first}: expected ${want[first]}, got ${got[first]}`);
  }
}

function assertIndexAndLayerMatch(gl: WebGL2RenderingContext): void {
  for (const set of borderVectorSets) {
    const table = borderIndexTable(set.points, set.closed, set.width, set.period, borderVectorStyle);
    assertBytesEqual(
      borderLayerGpu(gl, set.points, set.closed, set.width, set.period, identityStyle(), WHITE),
      expectedIndexView(table),
      `${set.name} index table`,
    );
    assertBytesEqual(
      borderLayerGpu(gl, set.points, set.closed, set.width, set.period, borderVectorStyle, COLOUR),
      borderLayerReference(set.points, set.closed, set.width, set.period, borderVectorStyle, COLOUR),
      `${set.name} layer`,
    );
  }
}

export const bordersCases: readonly GpuCase[] = [
  { name: 'borders: outline layer equals the CPU reference', run: onFreshGl(assertIndexAndLayerMatch) },
];
