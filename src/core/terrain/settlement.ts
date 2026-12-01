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
  const e=checkShape(o);if(e)return e;
  const n=o.width*o.height,{factors,excluded}=o;
  if(!Array.isArray(factors)||factors.length<1||(excluded!==undefined&&!validBinary(excluded,n)))return {ok:false,code:'INPUT'};
  if(factors.length>8)return {ok:false,code:'LIMIT'};
  let total=0;
  for(const f of factors){
    if(!f||!(Array.isArray(f.values)||f.values instanceof Float64Array)||f.values.length!==n||
      !Number.isFinite(f.low)||!Number.isFinite(f.high)||f.high<=f.low||!Number.isFinite(f.high-f.low)||
      !Number.isFinite(f.weight)||f.weight<=0||f.weight>1000000||
      (f.prefer!=='higher'&&f.prefer!=='lower'))return {ok:false,code:'INPUT'};
    for(let i=0;i<n;i++)if(!Number.isFinite(f.values[i])&&!(f.prefer==='lower'&&f.values[i]===Infinity))return {ok:false,code:'INPUT'};
    total+=f.weight;
  }
  const score=new Float64Array(n),eligible=new Uint8Array(n);
  for(let i=0;i<n;i++){
    if(excluded?.[i])continue;
    eligible[i]=1;let sum=0;
    for(const f of factors){
      const x=f.values[i],t=x<=f.low?0:x>=f.high?1:(x-f.low)/(f.high-f.low);
      sum+=(f.prefer==='higher'?t:1-t)*(f.weight/total);
    }
    score[i]=Math.min(1,sum);
  }
  return {ok:true,score,eligible};
}
