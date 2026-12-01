import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type ContourOptions = ElevationGrid & Readonly<{ level: number; maxSegments?: number }>;
export type ContourResult = TerrainFailure | Readonly<{
  ok: true;
  /** Packed x1,y1,x2,y2, in sample coordinates; row-major cell order. */
  segments: Float64Array;
}>;
export function extractTerrainContours(options: ContourOptions): ContourResult {
  return { ok: false, code: 'INPUT' };
}
