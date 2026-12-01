import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type BiomeRule = Readonly<{
  id: number;
  minElevation?: number; maxElevation?: number;
  minLatitude?: number; maxLatitude?: number;
  minMoisture?: number; maxMoisture?: number;
}>;
export type BiomeOptions = ElevationGrid & Readonly<{
  /** Signed degrees, supplied per cell; no implicit map projection. */
  latitude: readonly number[] | Float64Array;
  /** Optional normalized moisture, supplied per cell. */
  moisture?: readonly number[] | Float64Array;
  /** First matching inclusive rule wins, 1..65535; at most 32 rules. */
  rules: readonly BiomeRule[];
}>;
export type BiomeResult = TerrainFailure | Readonly<{ ok: true; ids: Uint16Array }>;
export function classifyTerrainBiomes(options: BiomeOptions): BiomeResult {
  return {ok:false,code:'INPUT'};
}
