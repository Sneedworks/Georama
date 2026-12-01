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
  const e=checkElevationGrid(o);if(e)return e;
  const {width:w,height:h,heights:z,latitude:lat,wind,equatorTemperature:equator,polarCooling:polar,lapseRate:lapse,
    incomingMoisture:incoming,backgroundFraction:bg,upliftFractionPerUnit:uplift}=o,n=w*h,ref=o.referenceElevation??0;
  if(!validScalar(lat,n,-90,90)||!Number.isFinite(equator)||!Number.isFinite(ref)||
    !Number.isFinite(polar)||polar<0||!Number.isFinite(lapse)||lapse<0||
    !Number.isFinite(incoming)||incoming<0||!Number.isFinite(bg)||bg<0||bg>1||
    !Number.isFinite(uplift)||uplift<0||!['east','west','south','north'].includes(wind))return {ok:false,code:'INPUT'};
  const temperature=new Float64Array(n),precipitation=new Float64Array(n),remainingMoisture=new Float64Array(n);
  for(let i=0;i<n;i++){
    const cooling=lapse===0?0:(z[i]-ref)*lapse;
    const t=equator-polar*Math.sin(lat[i]*Math.PI/180)**2-cooling;
    if(!Number.isFinite(t))return {ok:false,code:'LIMIT'};temperature[i]=t;
  }
  const horizontal=wind==='east'||wind==='west',reverse=wind==='west'||wind==='north';
  const lines=horizontal?h:w,len=horizontal?w:h;
  for(let line=0;line<lines;line++){
    let moisture=incoming,prior=0;
    for(let step=0;step<len;step++){
      const p=reverse?len-1-step:step,i=horizontal?line*w+p:p*w+line;
      const rise=step===0||uplift===0?0:Math.max(0,z[i]-prior);
      if(!Number.isFinite(rise))return {ok:false,code:'LIMIT'};
      const fraction=Math.min(1,bg+rise*uplift);
      const rain=moisture*fraction;
      precipitation[i]=rain;moisture-=rain;remainingMoisture[i]=moisture;prior=z[i];
    }
  }
  return {ok:true,temperature,precipitation,remainingMoisture};
}
