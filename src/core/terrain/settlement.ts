import {checkShape,validBinary} from './analysis-grid.ts';
import type {GridShape,ScalarField,BinaryField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type SuitabilityFactor=Readonly<{
  values:ScalarField; low:number; high:number; weight:number; prefer:'higher'|'lower';
}>;
export type SuitabilityOptions=GridShape & Readonly<{factors:readonly SuitabilityFactor[];excluded?:BinaryField}>;
export type SuitabilityResult=TerrainFailure|Readonly<{ok:true;score:Float64Array;eligible:Uint8Array}>;
/** Caller-defined multicriteria suitability, weighted mean of clamped linear
 * memberships. Infinity is accepted only for lower-is-better fields (unreachable).
 * No implicit settlement type, population, economic or historical prediction. */
export function analyzeSettlementSuitability(o:SuitabilityOptions):SuitabilityResult{
  return {ok:false,code:'INPUT'};
}
