import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type HillshadeOptions = ElevationGrid & Readonly<{
  cellSizeX?: number; cellSizeY?: number; verticalScale?: number;
  /** Vector toward the light; x right, y down, z up. */
  light: readonly [number, number, number];
}>;
export type HillshadeResult = TerrainFailure | Readonly<{ ok: true; intensity: Uint8Array }>;
export function computeHillshade(options: HillshadeOptions): HillshadeResult {
  return { ok: false, code: 'INPUT' };
}
