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
/** Indexed binary heap, at most one pending entry per cell. Ties by distance,
 * source index, then node index. Equal-cost parents retain first discovery.
 * Edge cost is the mean of endpoint costs times 1 or sqrt(2). Diagonal
 * steps require both intervening cardinal neighbours to be passable. */
function solve(o:AccessibilityOptions,goal=-1):AccessibilityResult{
  const e=checkCosts(o);if(e)return e;
  const {width:w,height:h,cost,sources}=o,n=w*h;
  if(!(Array.isArray(sources)||sources instanceof Int32Array)||sources.length<1)return {ok:false,code:'INPUT'};
  if(sources.length>n)return {ok:false,code:'LIMIT'};
  for(const s of sources)if(!isIndex(s,n)||cost[s]===Infinity)return {ok:false,code:'INPUT'};
  const distance=new Float64Array(n).fill(Infinity),source=new Int32Array(n).fill(-1),previous=new Int32Array(n).fill(-1);
  const heap=new Int32Array(n),pos=new Int32Array(n).fill(-1);let size=0;
  function less(a:number,b:number):boolean{return distance[a]<distance[b]||(distance[a]===distance[b]&&(source[a]<source[b]||(source[a]===source[b]&&a<b)));}
  function up(v:number,i:number):void{
    while(i>0){const p=(i-1)>>>1;if(!less(v,heap[p]))break;heap[i]=heap[p];pos[heap[i]]=i;i=p;}
    heap[i]=v;pos[v]=i;
  }
  function queue(v:number):void{up(v,pos[v]<0?size++:pos[v]);}
  function pop():number{
    const first=heap[0],v=heap[--size];pos[first]=-2;
    if(size===0)return first;
    let i=0;
    while(2*i+1<size){
      let c=2*i+1;if(c+1<size&&less(heap[c+1],heap[c]))c++;
      if(!less(heap[c],v))break;heap[i]=heap[c];pos[heap[i]]=i;i=c;
    }
    heap[i]=v;pos[v]=i;return first;
  }
  for(const s of sources){if(distance[s]===0)continue;distance[s]=0;source[s]=s;queue(s);}
  while(size){
    const i=pop();if(i===goal)break;
    const x=i%w,y=Math.floor(i/w);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if(dx===0&&dy===0)continue;
      const diagonal=dx!==0&&dy!==0;
      if(diagonal&&o.connectivity!==8)continue;
      const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;
      const j=yy*w+xx;
      if(cost[j]===Infinity||pos[j]===-2)continue;
      if(diagonal&&(cost[y*w+xx]===Infinity||cost[yy*w+x]===Infinity))continue;
      const d=distance[i]+(cost[i]+cost[j])*0.5*(diagonal?Math.SQRT2:1);
      if(d<distance[j]||(d===distance[j]&&source[i]<source[j])){
        distance[j]=d;source[j]=source[i];previous[j]=i;queue(j);
      }
    }
  }
  return {ok:true,distance,source,previous};
}
/** Multi-source least-cost access and deterministic nearest-source regions. */
export function analyzeAccessibility(o:AccessibilityOptions):AccessibilityResult{
  return solve(o);
}
/** Dijkstra with early termination on the goal. Returns no path if disconnected. */
export function findLeastCostPath(o:PathOptions):PathResult{
  const e=checkCosts(o);if(e)return e;
  const n=o.width*o.height;
  if(!isIndex(o.start,n)||!isIndex(o.goal,n)||o.cost[o.start]===Infinity||o.cost[o.goal]===Infinity)return {ok:false,code:'INPUT'};
  const r=solve({...o,sources:[o.start]},o.goal);if(!r.ok)return r;
  if(r.distance[o.goal]===Infinity)return {ok:true,reachable:false};
  let count=0;
  for(let i=o.goal;i!==-1;i=r.previous[i])count++;
  const path=new Int32Array(count);
  for(let i=o.goal;i!==-1;i=r.previous[i])path[--count]=i;
  return {ok:true,reachable:true,cost:r.distance[o.goal],path};
}
