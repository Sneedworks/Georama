import {checkElevationGrid} from './grid.ts';
import type {ElevationGrid,TerrainFailure} from './grid.ts';
export type MorphologyOptions=ElevationGrid & Readonly<{cellSizeX?:number;cellSizeY?:number}>;
export type MorphologyResult=TerrainFailure|Readonly<{ok:true;slope:Float64Array;aspect:Float64Array;ruggedness:Float64Array}>;
/** Slope in radians, downhill aspect clockwise from north (-1 for flat),
 * and RMS elevation difference to existing eight neighbours, in elevation units. */
export function analyzeTerrainMorphology(o:MorphologyOptions):MorphologyResult{
  const e=checkElevationGrid(o);if(e)return e;
  const {width:w,height:h,heights:z}=o,sx=o.cellSizeX??1,sy=o.cellSizeY??1;
  if(!Number.isFinite(sx)||sx<=0||!Number.isFinite(sy)||sy<=0)return {ok:false,code:'INPUT'};
  const n=w*h,slope=new Float64Array(n),aspect=new Float64Array(n),ruggedness=new Float64Array(n);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,l=Math.max(0,x-1),r=Math.min(w-1,x+1),t=Math.max(0,y-1),b=Math.min(h-1,y+1);
    const dx=l===r?0:(z[y*w+r]-z[y*w+l])/(r-l)/sx;
    const dy=t===b?0:(z[b*w+x]-z[t*w+x])/(b-t)/sy;
    if(!Number.isFinite(dx)||!Number.isFinite(dy))return {ok:false,code:'LIMIT'};
    slope[i]=Math.atan(Math.hypot(dx,dy));
    aspect[i]=dx===0&&dy===0?-1:(Math.atan2(-dx,dy)+2*Math.PI)%(2*Math.PI);
    // Scaled sum of squares avoids overflow when the RMS itself fits.
    let max=0,sum=0,count=0;
    for(let yy=t;yy<=b;yy++)for(let xx=l;xx<=r;xx++){
      if(xx===x&&yy===y)continue;
      const d=Math.abs(z[yy*w+xx]-z[i]);if(!Number.isFinite(d))return {ok:false,code:'LIMIT'};
      count++;
      if(d>max){sum=max===0?1:sum*(max/d)**2+1;max=d;}
      else if(max>0)sum+=(d/max)**2;
    }
    ruggedness[i]=count===0?0:max*Math.sqrt(Math.min(1,sum/count));
  }
  return {ok:true,slope,aspect,ruggedness};
}
