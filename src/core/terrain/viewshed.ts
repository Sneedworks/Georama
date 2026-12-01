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
  const e=checkElevationGrid(o);if(e)return e;
  const {width:w,height:h,heights:z,observer,radius}=o,n=w*h;
  const oh=o.observerHeight??0,th=o.targetHeight??0;
  if(!isIndex(observer,n)||!Number.isSafeInteger(radius)||radius<0||
    !Number.isFinite(oh)||oh<0||!Number.isFinite(th)||th<0)return {ok:false,code:'INPUT'};
  if(radius>128)return {ok:false,code:'LIMIT'};
  const eye=z[observer]+oh;if(!Number.isFinite(eye))return {ok:false,code:'LIMIT'};
  const visible=new Uint8Array(n),ox=observer%w,oy=Math.floor(observer/w);
  visible[observer]=1;
  for(let y=Math.max(0,oy-radius);y<=Math.min(h-1,oy+radius);y++)
    for(let x=Math.max(0,ox-radius);x<=Math.min(w-1,ox+radius);x++){
      const dx=x-ox,dy=y-oy,i=y*w+x;
      if(i===observer||dx*dx+dy*dy>radius*radius)continue;
      const target=z[i]+th;if(!Number.isFinite(target))return {ok:false,code:'LIMIT'};
      const steps=Math.max(Math.abs(dx),Math.abs(dy));
      let clear=true;
      for(let k=1;k<steps;k++){
        const t=k/steps,xx=Math.round(ox+dx*t),yy=Math.round(oy+dy*t);
        const line=eye*(1-t)+target*t;
        if(!Number.isFinite(line))return {ok:false,code:'LIMIT'};
        if(z[yy*w+xx]>line){clear=false;break;}
      }
      visible[i]=Number(clear);
    }
  return {ok:true,visible};
}
