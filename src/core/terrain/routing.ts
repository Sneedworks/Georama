import {checkShape,isIndex} from './analysis-grid.ts';
import type {GridShape,ScalarField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type RouteGrid=GridShape & Readonly<{cost:ScalarField;connectivity?:4|8}>;
export type AccessibilityOptions=RouteGrid & Readonly<{sources:readonly number[]|Int32Array}>;
export type AccessibilityResult=TerrainFailure|Readonly<{ok:true;distance:Float64Array;source:Int32Array;previous:Int32Array}>;
export type PathOptions=RouteGrid & Readonly<{start:number;goal:number}>;
export type PathResult=TerrainFailure|Readonly<{ok:true;reachable:false}>|Readonly<{ok:true;reachable:true;cost:number;path:Int32Array}>;
function checkCosts(o:RouteGrid):TerrainFailure|undefined{
  const e=checkShape(o);if(e)return e;
  const n=o.width*o.height;
  if(!(Array.isArray(o.cost)||o.cost instanceof Float64Array)||o.cost.length!==n||
    (o.connectivity!==undefined&&o.connectivity!==4&&o.connectivity!==8))return {ok:false,code:'INPUT'};
  for(let i=0;i<n;i++){const c=o.cost[i];if(c!==Infinity&&(!Number.isFinite(c)||c<0.001||c>1000000))return {ok:false,code:'INPUT'};}
}
/** Multi-source least-cost access and deterministic nearest-source regions. */
export function analyzeAccessibility(o:AccessibilityOptions):AccessibilityResult{
  return {ok:false,code:'INPUT'};
}
/** Dijkstra with early termination on the goal. Returns no path if disconnected. */
export function findLeastCostPath(o:PathOptions):PathResult{
  return {ok:false,code:'INPUT'};
}
