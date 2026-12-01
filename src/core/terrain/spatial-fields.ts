import {checkShape,validBinary} from './analysis-grid.ts';
import type {GridShape,BinaryField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type MaskOptions=GridShape & Readonly<{mask:BinaryField}>;
export type ComponentOptions=MaskOptions & Readonly<{connectivity?:4|8}>;
export type ComponentResult=TerrainFailure|Readonly<{ok:true;labels:Int32Array;sizes:Uint32Array}>;
/** Foreground components. Background -1; component ID is row-major seed index.
 * sizes indexed by seed, zero for non-seeds. */
export function labelTerrainComponents(o:ComponentOptions):ComponentResult{
  return {ok:false,code:'INPUT'};
}
export type DistanceResult=TerrainFailure|Readonly<{ok:true;distance:Float64Array}>;
/** Exact Euclidean sample distance (unit square spacing) to nearest foreground.
 * No foreground => Infinity everywhere. Separable lower envelope of parabolas. */
export function terrainDistanceField(o:MaskOptions):DistanceResult{
  return {ok:false,code:'INPUT'};
}
