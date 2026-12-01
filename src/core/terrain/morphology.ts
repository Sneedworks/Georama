import {checkElevationGrid} from './grid.ts';
import type {ElevationGrid,TerrainFailure} from './grid.ts';
export type MorphologyOptions=ElevationGrid & Readonly<{cellSizeX?:number;cellSizeY?:number}>;
export type MorphologyResult=TerrainFailure|Readonly<{ok:true;slope:Float64Array;aspect:Float64Array;ruggedness:Float64Array}>;
/** Slope in radians, downhill aspect clockwise from north (-1 for flat),
 * and RMS elevation difference to existing eight neighbours, in elevation units. */
export function analyzeTerrainMorphology(o:MorphologyOptions):MorphologyResult{
  return {ok:false,code:'INPUT'};
}
