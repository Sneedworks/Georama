import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type ContourOptions = ElevationGrid & Readonly<{ level: number; maxSegments?: number }>;
export type ContourResult = TerrainFailure | Readonly<{
  ok: true;
  /** Packed x1,y1,x2,y2, in sample coordinates; row-major cell order. */
  segments: Float64Array;
}>;
export function extractTerrainContours(options: ContourOptions): ContourResult {
  const error = checkElevationGrid(options);
  if (error) return error;
  const { width, height, heights, level } = options;
  const cap = options.maxSegments ?? 65536;
  if (!Number.isFinite(level) || !Number.isSafeInteger(cap) || cap < 1) return { ok: false, code: 'INPUT' };
  if (cap > 65536) return { ok: false, code: 'LIMIT' };
  const values: number[] = [];
  // Canonical edge orientation ensures neighbouring squares compute identical
  // crossings. Normalize distances before addition to avoid overflow.
  function fraction(a: number, b: number): number {
    const u = Math.abs(a), v = Math.abs(b), max = Math.max(u, v);
    return (u / max) / (u / max + v / max);
  }
  for (let y = 0; y + 1 < height; y++) for (let x = 0; x + 1 < width; x++) {
    const i = y * width + x;
    const a = heights[i] - level, b = heights[i + 1] - level;
    const c = heights[i + width + 1] - level, d = heights[i + width] - level;
    if (![a,b,c,d].every(Number.isFinite)) return { ok: false, code: 'LIMIT' };
    // Exact-level samples count as high. Constant plateaus emit nothing.
    const ah = a >= 0, bh = b >= 0, ch = c >= 0, dh = d >= 0;
    if (ah === bh && bh === ch && ch === dh) continue;
    const points: Array<readonly [number, number]> = [];
    if (ah !== bh) points.push([x + fraction(a,b), y]);         // top
    if (bh !== ch) points.push([x + 1, y + fraction(b,c)]);     // right
    if (dh !== ch) points.push([x + fraction(d,c), y + 1]);     // bottom
    if (ah !== dh) points.push([x, y + fraction(a,d)]);         // left
    function add(p: number, q: number): boolean {
      const [x1,y1] = points[p], [x2,y2] = points[q];
      if (x1 === x2 && y1 === y2) return true;
      if (values.length / 4 >= cap) return false;
      values.push(x1,y1,x2,y2);
      return true;
    }
    if (points.length === 2) {
      if (!add(0,1)) return { ok: false, code: 'LIMIT' };
    } else {
      // Bilinear asymptotic decider. Scale first to avoid product overflow.
      // Exact determinant ties choose top-right and bottom-left.
      const max = Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d));
      const q = (a/max)*(c/max) - (b/max)*(d/max);
      if (q >= 0 ? !add(0,1) || !add(2,3) : !add(0,3) || !add(1,2))
        return { ok: false, code: 'LIMIT' };
    }
  }
  // Per-cell segments, not stitched polylines. A coincident exact-level edge
  // may appear from both adjoining cells under the documented high rule.
  return { ok: true, segments: Float64Array.from(values) };
}
