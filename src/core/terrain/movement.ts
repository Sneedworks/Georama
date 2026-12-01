import {checkShape,validScalar,validBinary} from './analysis-grid.ts';
import type {GridShape,ScalarField,BinaryField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type MovementOptions=GridShape & Readonly<{
  slope:ScalarField; blocked?:BinaryField; friction?:ScalarField;
  baseCost?:number; slopePenalty?:number;
}>;
export type MovementResult=TerrainFailure|Readonly<{ok:true;cost:Float64Array}>;
/** Symmetric travel cost per unit sample distance; Infinity is impassable.
 * Caller chooses friction and penalty. No default prohibition on water. */
export function buildMovementCosts(o:MovementOptions):MovementResult{
  return {ok:false,code:'INPUT'};
}
