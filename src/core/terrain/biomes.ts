import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type BiomeRule = Readonly<{
  id: number;
  minElevation?: number; maxElevation?: number;
  minLatitude?: number; maxLatitude?: number;
  minMoisture?: number; maxMoisture?: number;
}>;
export type BiomeOptions = ElevationGrid & Readonly<{
  /** Signed degrees, supplied per cell; no implicit map projection. */
  latitude: readonly number[] | Float64Array;
  /** Optional normalized moisture, supplied per cell. */
  moisture?: readonly number[] | Float64Array;
  /** First matching inclusive rule wins, 1..65535; at most 32 rules. */
  rules: readonly BiomeRule[];
}>;
export type BiomeResult = TerrainFailure | Readonly<{ ok: true; ids: Uint16Array }>;
/** Experimental caller-defined rule classification, O(cells * rules). */
export function classifyTerrainBiomes(options: BiomeOptions): BiomeResult {
  const error = checkElevationGrid(options);
  if (error) return error;
  const { heights, latitude, moisture, rules } = options;
  const n=heights.length;
  function validField(v: readonly number[] | Float64Array, lo: number, hi: number): boolean {
    if (!(Array.isArray(v) || v instanceof Float64Array) || v.length!==n) return false;
    for(let i=0;i<n;i++) if(!Number.isFinite(v[i]) || v[i]<lo || v[i]>hi) return false;
    return true;
  }
  if(!validField(latitude,-90,90) || (moisture!==undefined && !validField(moisture,0,1)) ||
     !Array.isArray(rules)) return {ok:false,code:'INPUT'};
  if(rules.length>32) return {ok:false,code:'LIMIT'};
  function validRange(min: number|undefined,max: number|undefined,lo: number,hi: number): boolean {
    return (min===undefined || Number.isFinite(min) && min>=lo && min<=hi) &&
      (max===undefined || Number.isFinite(max) && max>=lo && max<=hi) &&
      (min===undefined || max===undefined || min<=max);
  }
  for(const r of rules) {
    if(!r || !Number.isSafeInteger(r.id) || r.id<1 || r.id>65535 ||
      !validRange(r.minElevation,r.maxElevation,-Infinity,Infinity) ||
      !validRange(r.minLatitude,r.maxLatitude,-90,90) ||
      !validRange(r.minMoisture,r.maxMoisture,0,1) ||
      (moisture===undefined && (r.minMoisture!==undefined || r.maxMoisture!==undefined))) return {ok:false,code:'INPUT'};
  }
  function includes(v:number,lo:number|undefined,hi:number|undefined):boolean {
    return (lo===undefined || v>=lo) && (hi===undefined || v<=hi);
  }
  const ids=new Uint16Array(n);
  for(let i=0;i<n;i++) {
    for(const r of rules) {
      if(includes(heights[i],r.minElevation,r.maxElevation) &&
        includes(latitude[i],r.minLatitude,r.maxLatitude) &&
        (moisture===undefined || includes(moisture[i],r.minMoisture,r.maxMoisture))) {
        ids[i]=r.id; break;
      }
    }
  }
  return {ok:true,ids};
}
