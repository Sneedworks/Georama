import { accumulateTerrainFlow } from './flow.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type DrainageOptions = ElevationGrid & Readonly<{ minContributingCells: number }>;
export type DrainageResult = TerrainFailure | Readonly<{
  ok: true; downstream: Int32Array; accumulation: Uint32Array;
  /** 1 for channel cells meeting the threshold, including terminal sinks. */
  rivers: Uint8Array;
  /** Row-major index of each cell's terminal sink. */
  outlet: Int32Array;
}>;
export function analyzeTerrainDrainage(options: DrainageOptions): DrainageResult {
  return { ok: false, code: 'INPUT' };
}
