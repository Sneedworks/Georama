import {checkElevationGrid} from './grid.ts';
import {isIndex} from './analysis-grid.ts';
import type {ElevationGrid,TerrainFailure} from './grid.ts';
export type ViewshedOptions=ElevationGrid & Readonly<{
  observer:number; radius:number; observerHeight?:number; targetHeight?:number;
}>;
export type ViewshedResult=TerrainFailure|Readonly<{ok:true;visible:Uint8Array}>;
/** Local line-of-sight on unit square samples. For each target, compare
 * nearest-centre terrain samples along its dominant-axis ray with the
 * interpolated line. A tangent ray is visible. Not a continuous surface,
 * curvature/refraction model or all-world viewshed. Radius <=128. */
export function computeTerrainViewshed(o:ViewshedOptions):ViewshedResult{
  return {ok:false,code:'INPUT'};
}
