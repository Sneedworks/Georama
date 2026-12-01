import {checkElevationGrid} from './grid.ts';
import {validScalar} from './analysis-grid.ts';
import type {ScalarField} from './analysis-grid.ts';
import type {ElevationGrid,TerrainFailure} from './grid.ts';
export type ClimateOptions=ElevationGrid & Readonly<{
  latitude:ScalarField;
  equatorTemperature:number; polarCooling:number; lapseRate:number; referenceElevation?:number;
  /** Direction of transport, not direction the wind originates from. */
  wind:'east'|'west'|'south'|'north';
  incomingMoisture:number; backgroundFraction:number; upliftFractionPerUnit:number;
}>;
export type ClimateResult=TerrainFailure|Readonly<{ok:true;temperature:Float64Array;precipitation:Float64Array;remainingMoisture:Float64Array}>;
/** Explicit toy climate model: temperature = equator - cooling*sin²(latitude)
 * - lapse*(z-reference). Independent cardinal transects lose a fraction of
 * incoming moisture at each sample; positive uphill rise increases that
 * fraction. No atmospheric circulation, ocean/evaporation, seasons or feedback. */
export function modelTerrainClimate(o:ClimateOptions):ClimateResult{
  return {ok:false,code:'INPUT'};
}
