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
  const e=checkShape(o);if(e)return e;
  const {width:w,height:h,downstream:d,runoff,channels}=o,n=w*h;
  if(!(Array.isArray(d)||d instanceof Int32Array)||d.length!==n||
    (runoff!==undefined&&!validScalar(runoff,n,0))||(channels!==undefined&&!validBinary(channels,n)))return {ok:false,code:'INPUT'};
  const indegree=new Uint8Array(n),maxOrder=new Uint8Array(n),ties=new Uint8Array(n);
  for(let i=0;i<n;i++){
    const j=d[i];if(j===-1)continue;
    if(!Number.isSafeInteger(j)||j<0||j>=n||j===i||Math.abs(i%w-j%w)>1||
      Math.abs(Math.floor(i/w)-Math.floor(j/w))>1||(channels?.[i]&&!channels[j]))return {ok:false,code:'INPUT'};
    indegree[j]++;
  }
  const queue=new Int32Array(n),discharge=runoff===undefined?new Float64Array(n).fill(1):Float64Array.from(runoff);
  let head=0,tail=0;for(let i=0;i<n;i++)if(indegree[i]===0)queue[tail++]=i;
  while(head<tail){
    const i=queue[head++],j=d[i];
    const order=channels!==undefined&&!channels[i]?0:Math.max(1,maxOrder[i]+Number(ties[i]>=2));
    maxOrder[i]=order;
    if(j<0)continue;
    discharge[j]+=discharge[i];if(!Number.isFinite(discharge[j]))return {ok:false,code:'LIMIT'};
    if(order>0){
      if(order>maxOrder[j]){maxOrder[j]=order;ties[j]=1;}
      else if(order===maxOrder[j])ties[j]++;
    }
    if(--indegree[j]===0)queue[tail++]=j;
  }
  if(head!==n)return {ok:false,code:'INPUT'};
  return {ok:true,discharge,strahler:maxOrder};
}
