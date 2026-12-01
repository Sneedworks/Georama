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
  const e=checkShape(o);if(e)return e;
  const n=o.width*o.height,base=o.baseCost??1,penalty=o.slopePenalty??4;
  if(!validScalar(o.slope,n,0,Math.PI/2)||
    (o.blocked!==undefined&&!validBinary(o.blocked,n))||
    (o.friction!==undefined&&!validScalar(o.friction,n,0.001,1000000))||
    !Number.isFinite(base)||base<0.001||base>1000000||
    !Number.isFinite(penalty)||penalty<0||penalty>1000000)return {ok:false,code:'INPUT'};
  const cost=new Float64Array(n);
  for(let i=0;i<n;i++){
    if(o.blocked?.[i]){cost[i]=Infinity;continue;}
    const v=base*(o.friction?.[i]??1)*(1+penalty*o.slope[i]/(Math.PI/2));
    if(v<0.001||v>1000000||!Number.isFinite(v))return {ok:false,code:'LIMIT'};
    cost[i]=v;
  }
  return {ok:true,cost};
}
