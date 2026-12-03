/** Experimental, portable graph intelligence for fictional-world networks.
 * Nodes and edges have stable caller-supplied array indices. No persistence,
 * asset semantics or implicit world facts. */
export type NetworkEdge=Readonly<{from:number;to:number;cost:number;capacity:number}>;
export type WorldNetwork=Readonly<{nodes:number;edges:readonly NetworkEdge[];disabled?:readonly number[]}>;
export type Failure=Readonly<{ok:false;code:'INPUT'|'LIMIT'}>;
type Valid=Readonly<{ok:true;active:Uint8Array}>;
const MAX_NODES=4096,MAX_EDGES=16384;
function index(i:number,n:number):boolean{return Number.isSafeInteger(i)&&i>=0&&i<n;}
function validate(g:WorldNetwork):Failure|Valid{
  if(!g||!Number.isSafeInteger(g.nodes)||g.nodes<1||!Array.isArray(g.edges))return {ok:false,code:'INPUT'};
  if(g.nodes>MAX_NODES||g.edges.length>MAX_EDGES)return {ok:false,code:'LIMIT'};
  const active=new Uint8Array(g.edges.length).fill(1);
  if(g.disabled!==undefined){
    if(!Array.isArray(g.disabled))return {ok:false,code:'INPUT'};
    if(g.disabled.length>MAX_EDGES)return {ok:false,code:'LIMIT'};
    for(const i of g.disabled){if(!index(i,g.edges.length))return {ok:false,code:'INPUT'};active[i]=0;}
  }
  for(const e of g.edges)if(!e||!index(e.from,g.nodes)||!index(e.to,g.nodes)||e.from===e.to||
    !Number.isSafeInteger(e.cost)||e.cost<1||e.cost>1000000||
    !Number.isSafeInteger(e.capacity)||e.capacity<0||e.capacity>1000000)return {ok:false,code:'INPUT'};
  return {ok:true,active};
}
export type AccessResult=Failure|Readonly<{ok:true;distance:Float64Array;source:Int32Array;previousEdge:Int32Array}>;
/** Directed shortest paths from one or more sources. Positive integer costs;
 * exact ties select the smallest source, then first discovery in edge order.
 * Zero-capacity links remain traversable: capacity and access are independent. */
export function networkAccessibility(g:WorldNetwork,sources:readonly number[]):AccessResult{
  return {ok:false,code:'INPUT'};
}
export type BottleneckResult=Failure|Readonly<{ok:true;bridges:Uint8Array;articulations:Uint8Array;component:Int32Array}>;
/** Undirected projection: ignores cost/capacity/direction, retains parallel
 * edges as distinct links. Iterative low-link DFS (no recursive call stack).
 * Components labelled by smallest node index. */
export function networkBottlenecks(g:WorldNetwork):BottleneckResult{
  return {ok:false,code:'INPUT'};
}
export type ResourceOptions=Readonly<{supply:readonly number[]|Uint32Array;demand:readonly number[]|Uint32Array;maxAugmentations?:number}>;
export type ResourceResult=Failure|Readonly<{ok:true;delivered:number;unmet:Uint32Array;unused:Uint32Array;edgeFlow:Uint32Array;cut:Uint8Array}>;
/** Single fungible resource, directed capacities, no time or price model.
 * Edmonds-Karp residual BFS; deterministic edge-order ties. A super-source
 * and sink model local supply and demand. Explicit work cap returns LIMIT
 * rather than publishing an incomplete solution. */
export function allocateNetworkResource(g:WorldNetwork,o:ResourceOptions):ResourceResult{
  return {ok:false,code:'INPUT'};
}
export type ScenarioResult=Failure|Readonly<{ok:true;baseline:Exclude<AccessResult,Failure>;scenario:Exclude<AccessResult,Failure>;newlyUnreachable:Uint8Array;costDelta:Float64Array}>;
/** Counterfactual link removal; does not mutate canonical graph. NaN delta
 * means both states unreachable, +Infinity means newly disconnected. */
export function compareNetworkClosure(g:WorldNetwork,sources:readonly number[],closures:readonly number[]):ScenarioResult{
  return {ok:false,code:'INPUT'};
}
