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
  const v=validate(g);if(!v.ok)return v;
  const n=g.nodes;
  if(!Array.isArray(sources)||sources.length===0)return {ok:false,code:'INPUT'};
  if(sources.length>n)return {ok:false,code:'LIMIT'};
  for(const s of sources)if(!index(s,n))return {ok:false,code:'INPUT'};
  const adj=Array.from({length:n},()=>[] as number[]);
  for(let i=0;i<g.edges.length;i++)if(v.active[i])adj[g.edges[i].from].push(i);
  const distance=new Float64Array(n).fill(Infinity),source=new Int32Array(n).fill(-1),previousEdge=new Int32Array(n).fill(-1),done=new Uint8Array(n);
  for(const s of sources){distance[s]=0;source[s]=s;}
  // Bounded dense selection avoids an unbounded duplicate-entry queue.
  // O(V²+E), capped at 4096 nodes.
  for(let pass=0;pass<n;pass++){
    let i=-1;
    for(let j=0;j<n;j++)if(!done[j]&&Number.isFinite(distance[j])&&(i<0||distance[j]<distance[i]||
      (distance[j]===distance[i]&&source[j]<source[i])))i=j;
    if(i<0)break;
    done[i]=1;
    for(const k of adj[i]){
      const e=g.edges[k],j=e.to,d=distance[i]+e.cost;
      if(d<distance[j]||(d===distance[j]&&source[i]<source[j])){
        distance[j]=d;source[j]=source[i];previousEdge[j]=k;
      }
    }
  }
  return {ok:true,distance,source,previousEdge};
}
export type BottleneckResult=Failure|Readonly<{ok:true;bridges:Uint8Array;articulations:Uint8Array;component:Int32Array}>;
/** Undirected projection: ignores cost/capacity/direction, retains parallel
 * edges as distinct links. Iterative low-link DFS (no recursive call stack).
 * Components labelled by smallest node index. */
export function networkBottlenecks(g:WorldNetwork):BottleneckResult{
  const v=validate(g);if(!v.ok)return v;
  const n=g.nodes,adj=Array.from({length:n},()=>[] as number[]);
  for(let k=0;k<g.edges.length;k++)if(v.active[k]){const e=g.edges[k];adj[e.from].push(k);adj[e.to].push(k);}
  const bridges=new Uint8Array(g.edges.length),articulations=new Uint8Array(n),component=new Int32Array(n).fill(-1);
  const discovery=new Int32Array(n).fill(-1),low=new Int32Array(n),parent=new Int32Array(n).fill(-1),cursor=new Uint32Array(n),children=new Uint32Array(n),stack=new Int32Array(n);
  let time=0;
  for(let root=0;root<n;root++){
    if(discovery[root]>=0)continue;
    discovery[root]=low[root]=time++;component[root]=root;
    let size=1;stack[0]=root;
    while(size){
      const i=stack[size-1];
      if(cursor[i]<adj[i].length){
        const k=adj[i][cursor[i]++];if(k===parent[i])continue;
        const e=g.edges[k],j=e.from===i?e.to:e.from;
        if(discovery[j]<0){
          parent[j]=k;children[i]++;discovery[j]=low[j]=time++;component[j]=root;stack[size++]=j;
        }else low[i]=Math.min(low[i],discovery[j]);
      }else{
        size--;
        const k=parent[i];
        if(k<0){if(children[i]>1)articulations[i]=1;continue;}
        const e=g.edges[k],p=e.from===i?e.to:e.from;
        low[p]=Math.min(low[p],low[i]);
        if(low[i]>discovery[p])bridges[k]=1;
        if(parent[p]>=0&&low[i]>=discovery[p])articulations[p]=1;
      }
    }
  }
  return {ok:true,bridges,articulations,component};
}
export type ResourceOptions=Readonly<{supply:readonly number[]|Uint32Array;demand:readonly number[]|Uint32Array;maxAugmentations?:number}>;
export type ResourceResult=Failure|Readonly<{ok:true;delivered:number;unmet:Uint32Array;unused:Uint32Array;edgeFlow:Uint32Array;cut:Uint8Array}>;
/** Single fungible resource, directed capacities, no time or price model.
 * Edmonds-Karp residual BFS; deterministic edge-order ties. A super-source
 * and sink model local supply and demand. Explicit work cap returns LIMIT
 * rather than publishing an incomplete solution. */
export function allocateNetworkResource(g:WorldNetwork,o:ResourceOptions):ResourceResult{
  const v=validate(g);if(!v.ok)return v;
  const n=g.nodes;
  if(!o)return {ok:false,code:'INPUT'};
  for(const a of [o.supply,o.demand]){
    if(!(Array.isArray(a)||a instanceof Uint32Array)||a.length!==n)return {ok:false,code:'INPUT'};
    for(const x of a)if(!Number.isSafeInteger(x)||x<0||x>1000000)return {ok:false,code:'INPUT'};
  }
  const cap=o.maxAugmentations??4096;
  if(!Number.isSafeInteger(cap)||cap<1)return {ok:false,code:'INPUT'};
  if(cap>4096)return {ok:false,code:'LIMIT'};
  const S=n,T=n+1,adj=Array.from({length:n+2},()=>[] as number[]);
  const to:number[]=[],res:number[]=[];
  function link(a:number,b:number,c:number):number{
    const k=to.length;to.push(b,a);res.push(c,0);adj[a].push(k);adj[b].push(k+1);return k;
  }
  const edgeRef=new Int32Array(g.edges.length).fill(-1),sRef=new Int32Array(n),dRef=new Int32Array(n);
  for(let i=0;i<g.edges.length;i++)if(v.active[i]){const e=g.edges[i];edgeRef[i]=link(e.from,e.to,e.capacity);}
  for(let i=0;i<n;i++){sRef[i]=link(S,i,o.supply[i]);dRef[i]=link(i,T,o.demand[i]);}
  const prev=new Int32Array(n+2),queue=new Int32Array(n+2);
  let delivered=0,steps=0;
  for(;;){
    prev.fill(-1);prev[S]=-2;queue[0]=S;let head=0,tail=1;
    while(head<tail&&prev[T]===-1){
      const a=queue[head++];
      for(const k of adj[a])if(res[k]>0&&prev[to[k]]===-1){const b=to[k];prev[b]=k;queue[tail++]=b;if(b===T)break;}
    }
    if(prev[T]===-1)break;
    if(steps++>=cap)return {ok:false,code:'LIMIT'};
    let amount=Infinity;
    for(let i=T;i!==S;){const k=prev[i];amount=Math.min(amount,res[k]);i=to[k^1];}
    for(let i=T;i!==S;){const k=prev[i];res[k]-=amount;res[k^1]+=amount;i=to[k^1];}
    delivered+=amount;
  }
  const unmet=new Uint32Array(n),unused=new Uint32Array(n),edgeFlow=new Uint32Array(g.edges.length),cut=new Uint8Array(n);
  for(let i=0;i<n;i++){unused[i]=res[sRef[i]];unmet[i]=res[dRef[i]];cut[i]=Number(prev[i]!==-1);}
  for(let i=0;i<edgeRef.length;i++)if(edgeRef[i]>=0)edgeFlow[i]=res[edgeRef[i]^1];
  return {ok:true,delivered,unmet,unused,edgeFlow,cut};
}
export type ScenarioResult=Failure|Readonly<{ok:true;baseline:Exclude<AccessResult,Failure>;scenario:Exclude<AccessResult,Failure>;newlyUnreachable:Uint8Array;costDelta:Float64Array}>;
/** Counterfactual link removal; does not mutate canonical graph. NaN delta
 * means both states unreachable, +Infinity means newly disconnected. */
export function compareNetworkClosure(g:WorldNetwork,sources:readonly number[],closures:readonly number[]):ScenarioResult{
  const baseline=networkAccessibility(g,sources);if(!baseline.ok)return baseline;
  if(!Array.isArray(closures))return {ok:false,code:'INPUT'};
  if(closures.length>MAX_EDGES)return {ok:false,code:'LIMIT'};
  for(const k of closures)if(!index(k,g.edges.length))return {ok:false,code:'INPUT'};
  const disabled=[...new Set([...(g.disabled??[]),...closures])];
  const scenario=networkAccessibility({...g,disabled},sources);if(!scenario.ok)return scenario;
  const newlyUnreachable=new Uint8Array(g.nodes),costDelta=new Float64Array(g.nodes);
  for(let i=0;i<g.nodes;i++){
    costDelta[i]=scenario.distance[i]-baseline.distance[i];
    newlyUnreachable[i]=Number(Number.isFinite(baseline.distance[i])&&scenario.distance[i]===Infinity);
  }
  return {ok:true,baseline,scenario,newlyUnreachable,costDelta};
}
