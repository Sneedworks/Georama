import {checkShape,validBinary} from './analysis-grid.ts';
import type {GridShape,BinaryField} from './analysis-grid.ts';
import type {TerrainFailure} from './grid.ts';
export type MaskOptions=GridShape & Readonly<{mask:BinaryField}>;
export type ComponentOptions=MaskOptions & Readonly<{connectivity?:4|8}>;
export type ComponentResult=TerrainFailure|Readonly<{ok:true;labels:Int32Array;sizes:Uint32Array}>;
/** Foreground components. Background -1; component ID is row-major seed index.
 * sizes indexed by seed, zero for non-seeds. */
export function labelTerrainComponents(o:ComponentOptions):ComponentResult{
  const e=checkShape(o);if(e)return e;
  const {width:w,height:h,mask}=o,n=w*h,c=o.connectivity??4;
  if(!validBinary(mask,n)||(c!==4&&c!==8))return {ok:false,code:'INPUT'};
  const labels=new Int32Array(n).fill(-1),sizes=new Uint32Array(n),queue=new Int32Array(n);
  for(let i=0;i<n;i++){
    if(!mask[i]||labels[i]>=0)continue;
    let head=0,tail=1;queue[0]=i;labels[i]=i;
    while(head<tail){
      const p=queue[head++],x=p%w,y=Math.floor(p/w);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if((dx===0&&dy===0)||(c===4&&dx!==0&&dy!==0))continue;
        const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;
        const j=yy*w+xx;if(!mask[j]||labels[j]>=0)continue;
        labels[j]=i;queue[tail++]=j;
      }
    }
    sizes[i]=tail;
  }
  return {ok:true,labels,sizes};
}
export type DistanceResult=TerrainFailure|Readonly<{ok:true;distance:Float64Array}>;
/** Exact Euclidean sample distance (unit square spacing) to nearest foreground.
 * No foreground => Infinity everywhere. Separable lower envelope of parabolas. */
export function terrainDistanceField(o:MaskOptions):DistanceResult{
  const e=checkShape(o);if(e)return e;
  const {width:w,height:h,mask}=o,n=w*h;
  if(!validBinary(mask,n))return {ok:false,code:'INPUT'};
  const distance=new Float64Array(n),len=Math.max(w,h);
  const input=new Float64Array(len),v=new Int32Array(len),bounds=new Float64Array(len+1);
  function transform(count:number,write:(i:number,d:number)=>void):void{
    let k=-1;
    for(let q=0;q<count;q++){
      if(!Number.isFinite(input[q]))continue;
      let s=-Infinity;
      while(k>=0){
        const p=v[k];s=((input[q]+q*q)-(input[p]+p*p))/(2*(q-p));
        if(s>bounds[k])break;
        k--;
      }
      k++;v[k]=q;bounds[k]=k===0?-Infinity:s;bounds[k+1]=Infinity;
    }
    if(k<0){for(let q=0;q<count;q++)write(q,Infinity);return;}
    let j=0;
    for(let q=0;q<count;q++){while(j<k&&bounds[j+1]<q)j++;const p=v[j];write(q,input[p]+(q-p)**2);}
  }
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++)input[x]=mask[y*w+x]?0:Infinity;
    transform(w,(x,d)=>{distance[y*w+x]=d;});
  }
  for(let x=0;x<w;x++){
    for(let y=0;y<h;y++)input[y]=distance[y*w+x];
    transform(h,(y,d)=>{distance[y*w+x]=Math.sqrt(d);});
  }
  return {ok:true,distance};
}
