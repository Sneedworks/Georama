import type { TerrainFailure } from './grid.ts';
export type GridShape = Readonly<{width:number;height:number;maxCells?:number}>;
export function checkShape(o:GridShape):TerrainFailure|undefined {
  if(!o || !Number.isSafeInteger(o.width)||!Number.isSafeInteger(o.height)||o.width<1||o.height<1) return {ok:false,code:'INPUT'};
  const cap=o.maxCells??1048576;
  if(!Number.isSafeInteger(cap)||cap<1)return {ok:false,code:'INPUT'};
  if(o.width>4096||o.height>4096||o.width*o.height>1048576||cap>1048576||o.width*o.height>cap)return {ok:false,code:'LIMIT'};
}
export type ScalarField=readonly number[]|Float64Array;
export type BinaryField=readonly number[]|Uint8Array;
export function validScalar(a:ScalarField,n:number,lo=-Infinity,hi=Infinity):boolean{
  if(!(Array.isArray(a)||a instanceof Float64Array)||a.length!==n)return false;
  for(let i=0;i<n;i++)if(!Number.isFinite(a[i])||a[i]<lo||a[i]>hi)return false;
  return true;
}
export function validBinary(a:BinaryField,n:number):boolean{
  if(!(Array.isArray(a)||a instanceof Uint8Array)||a.length!==n)return false;
  for(let i=0;i<n;i++)if(a[i]!==0&&a[i]!==1)return false;
  return true;
}
export function isIndex(i:number,n:number):boolean{return Number.isSafeInteger(i)&&i>=0&&i<n;}
