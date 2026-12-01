import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type DepressionResult = TerrainFailure | Readonly<{
  ok: true;
  /** Minimum spill surface for D8 connectivity to any boundary cell. */
  filled: Float64Array;
  /** Acyclic priority-flood parent toward the edge, -1 at boundary outlets. */
  downstream: Int32Array;
  /** Unit contribution accumulation along the parent forest, not steepest D8. */
  accumulation: Uint32Array;
  /** -1 unraised, otherwise minimum row-major index of equal-spill raised component. */
  lake: Int32Array;
}>;
export function conditionTerrainDepressions(options: ElevationGrid): DepressionResult {
  return {ok:false,code:'INPUT'};
}
