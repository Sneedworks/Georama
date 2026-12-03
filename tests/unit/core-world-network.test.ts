import {describe,it,expect} from 'vitest';
import {networkAccessibility,networkBottlenecks,allocateNetworkResource,compareNetworkClosure} from '../../src/core/world/network.ts';
const edge=(from:number,to:number,cost=1,capacity=5)=>({from,to,cost,capacity});
describe('fictional world network intelligence',()=>{
  it('known access: directed routes, shortest costs and deterministic source ties',()=>{
    const g={nodes:5,edges:[edge(0,2,2),edge(1,2,2),edge(2,3,1),edge(0,3,10)]};
    expect(networkAccessibility(g,[1,0])).toEqual({ok:true,distance:new Float64Array([0,0,2,3,Infinity]),source:new Int32Array([0,1,0,0,-1]),previousEdge:new Int32Array([-1,-1,0,2,-1])});
  });
  it('known bottlenecks: parallel links do not count as bridges',()=>{
    const g={nodes:6,edges:[edge(0,1),edge(1,2),edge(2,0),edge(2,3),edge(3,4),edge(4,3)]};
    expect(networkBottlenecks(g)).toEqual({ok:true,bridges:new Uint8Array([0,0,0,1,0,0]),articulations:new Uint8Array([0,0,1,1,0,0]),component:new Int32Array([0,0,0,0,0,5])});
  });
  it('known supply: a bridge capacity limits delivery and exposes a residual cut',()=>{
    const g={nodes:3,edges:[edge(0,1,1,8),edge(1,2,1,3)]};
    expect(allocateNetworkResource(g,{supply:[10,0,0],demand:[0,0,7]})).toEqual({ok:true,delivered:3,unmet:new Uint32Array([0,0,4]),unused:new Uint32Array([7,0,0]),edgeFlow:new Uint32Array([3,3]),cut:new Uint8Array([1,1,0])});
  });
  it('known closure: alternative route, isolation and unchanged graph',()=>{
    const edges=Object.freeze([edge(0,1),edge(1,2),edge(0,2,4),edge(2,3)]);
    const g={nodes:5,edges};
    const r=compareNetworkClosure(g,[0],[1,3]);expect(r.ok).toBe(true);if(!r.ok)return;
    expect(r.baseline.distance).toEqual(new Float64Array([0,1,2,3,Infinity]));
    expect(r.scenario.distance).toEqual(new Float64Array([0,1,4,Infinity,Infinity]));
    expect(r.costDelta).toEqual(new Float64Array([0,0,2,Infinity,NaN]));
    expect(r.newlyUnreachable).toEqual(new Uint8Array([0,0,0,1,0]));
    expect(g.edges).toHaveLength(4);
  });
  it('matches exhaustive cut enumeration and flow conservation on seeded tiny networks',()=>{
    let seed=12345;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24;};
    for(let trial=0;trial<40;trial++){
      const n=5,edges=[] as ReturnType<typeof edge>[];
      for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j&&rnd()%3===0)edges.push(edge(i,j,1,rnd()%7));
      const supply=Array.from({length:n},()=>rnd()%6),demand=Array.from({length:n},()=>rnd()%6);
      let expected=Infinity;
      for(let mask=0;mask<1<<n;mask++){
        let c=0;
        for(let i=0;i<n;i++)c+=(mask&(1<<i))?demand[i]:supply[i];
        for(const e of edges)if((mask&(1<<e.from))&&!(mask&(1<<e.to)))c+=e.capacity;
        expected=Math.min(expected,c);
      }
      const r=allocateNetworkResource({nodes:n,edges},{supply,demand});expect(r.ok).toBe(true);if(!r.ok)continue;
      expect(r.delivered).toBe(expected);
      let cut=0,delivered=0;
      const net=supply.map((s,i)=>s-r.unused[i]-demand[i]+r.unmet[i]);
      for(let i=0;i<n;i++){delivered+=demand[i]-r.unmet[i];cut+=r.cut[i]?demand[i]:supply[i];}
      edges.forEach((e,k)=>{expect(r.edgeFlow[k]).toBeLessThanOrEqual(e.capacity);net[e.from]-=r.edgeFlow[k];net[e.to]+=r.edgeFlow[k];if(r.cut[e.from]&&!r.cut[e.to])cut+=e.capacity;});
      expect(net).toEqual(new Array(n).fill(0));expect(delivered).toBe(expected);expect(cut).toBe(expected);
    }
  });
  it('matches literal edge and node removal connectivity oracles',()=>{
    let seed=733;
    for(let trial=0;trial<30;trial++){
      const nodes=7,edges=[] as ReturnType<typeof edge>[];
      for(let k=0;k<18;k++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const a=(seed>>>8)%nodes,b=(seed>>>16)%nodes;if(a!==b)edges.push(edge(a,b));}
      const count=(skipEdge=-1,skipNode=-1)=>{
        const seen=new Set<number>();let components=0;
        for(let i=0;i<nodes;i++)if(i!==skipNode&&!seen.has(i)){
          components++;const q=[i];seen.add(i);
          for(let head=0;head<q.length;head++)edges.forEach((e,k)=>{if(k===skipEdge||e.from===skipNode||e.to===skipNode)return;const j=e.from===q[head]?e.to:e.to===q[head]?e.from:-1;if(j>=0&&!seen.has(j)){seen.add(j);q.push(j);}});
        }return components;
      };
      const r=networkBottlenecks({nodes,edges});expect(r.ok).toBe(true);if(!r.ok)continue;
      const c=count();
      expect(r.bridges).toEqual(Uint8Array.from(edges,(_,k)=>Number(count(k)>c)));
      expect(r.articulations).toEqual(Uint8Array.from({length:nodes},(_,k)=>Number(count(-1,k)>c)));
    }
  });
  it('matches independent shortest-path relaxation on small directed graphs',()=>{
    let seed=29;
    for(let trial=0;trial<30;trial++){
      const nodes=8,edges=[] as ReturnType<typeof edge>[];
      for(let k=0;k<24;k++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const a=(seed>>>8)%nodes,b=(seed>>>16)%nodes;if(a!==b)edges.push(edge(a,b,1+seed%9));}
      const d=new Float64Array(nodes).fill(Infinity);d[0]=d[1]=0;
      for(let pass=0;pass<nodes;pass++)for(const e of edges)d[e.to]=Math.min(d[e.to],d[e.from]+e.cost);
      const r=networkAccessibility({nodes,edges},[1,0]);expect(r.ok).toBe(true);if(r.ok)expect(r.distance).toEqual(d);
    }
  });
  it('rejects invalid endpoints and capacities, caps work without publishing partial answers',()=>{
    expect(networkAccessibility({nodes:2,edges:[edge(0,2)]},[0])).toEqual({ok:false,code:'INPUT'});
    expect(networkBottlenecks({nodes:4097,edges:[]})).toEqual({ok:false,code:'LIMIT'});
    expect(allocateNetworkResource({nodes:2,edges:[edge(0,1,1,-1)]},{supply:[1,0],demand:[0,1]})).toEqual({ok:false,code:'INPUT'});
    expect(allocateNetworkResource({nodes:2,edges:[]},{supply:[1,1],demand:[1,1],maxAugmentations:1})).toEqual({ok:false,code:'LIMIT'});
    expect(compareNetworkClosure({nodes:2,edges:[]},[0],[0])).toEqual({ok:false,code:'INPUT'});
  });
});
