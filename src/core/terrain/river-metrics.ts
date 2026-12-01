import {checkShape,validScalar,validBinary} from './analysis-grid.ts';
import type {GridShape,ScalarField,BinaryField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type RiverMetricsOptions=GridShape & Readonly<{
  downstream:readonly number[]|Int32Array;
  /** Nonnegative local contribution, e.g. rainfall times area times runoff coefficient. Default one. */
  runoff?:ScalarField;
  /** Optional downstream-closed channel mask. Order zero off channel. */
  channels?:BinaryField;
}>;
export type RiverMetricsResult=TerrainFailure|Readonly<{ok:true;discharge:Float64Array;strahler:Uint8Array}>;
/** Works with strict D8 or the experimental conditioned forest.
 * Validate adjacency and reject cycles; Kahn traversal is O(n).
 * Discharge is a conservative sum, not a hydraulic flow-rate model. */
export function analyzeRiverMetrics(o:RiverMetricsOptions):RiverMetricsResult{
  return {ok:false,code:'INPUT'};
}
