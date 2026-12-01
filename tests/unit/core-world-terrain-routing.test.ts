import {describe,it,expect} from 'vitest';
import {buildMovementCosts} from '../../src/core/terrain/movement.ts';
import {analyzeAccessibility,findLeastCostPath} from '../../src/core/terrain/routing.ts';
import {analyzeRiverMetrics} from '../../src/core/terrain/river-metrics.ts';
describe('world terrain movement and hydrology',()=>{
  it('known movement: caller slope penalty, friction and impassable cells',()=>{
    expect(buildMovementCosts({width:4,height:1,slope:[0,Math.PI/4,Math.PI/2,0],blocked:[0,0,0,1],friction:[1,2,1,1]}))
      .toEqual({ok:true,cost:new Float64Array([1,6,5,Infinity])});
  });
  it('known path: avoids costly cells and never crosses blocked corners',()=>{
    expect(findLeastCostPath({width:3,height:2,cost:[1,100,1,1,1,1],start:0,goal:2}))
      .toEqual({ok:true,reachable:true,cost:4,path:new Int32Array([0,3,4,5,2])});
    expect(findLeastCostPath({width:2,height:2,cost:[1,Infinity,Infinity,1],start:0,goal:3,connectivity:8})).toEqual({ok:true,reachable:false});
  });
  it('known accessibility: equal-cost source ties choose smallest index, regardless of source order',()=>{
    const r=analyzeAccessibility({width:5,height:1,cost:[1,1,1,1,1],sources:[4,0]});
    expect(r).toEqual({ok:true,distance:new Float64Array([0,1,2,1,0]),source:new Int32Array([0,0,0,4,4]),previous:new Int32Array([-1,0,1,4,-1])});
  });
  it('matches literal repeated relaxation on randomized small cost rasters',()=>{
    let seed=127;
    for(let trial=0;trial<20;trial++){
      const width=5,height=4,n=20;
      const cost=Float64Array.from({length:n},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%5===0?Infinity:1+seed%9;});
      cost[0]=1;cost[n-1]=1;
      const expected=new Float64Array(n).fill(Infinity);expected[0]=expected[n-1]=0;
      for(let pass=0;pass<n;pass++)for(let i=0;i<n;i++){
        if(cost[i]===Infinity)continue;
        for(let j=0;j<n;j++)if(Math.abs(i%width-j%width)+Math.abs(Math.floor(i/width)-Math.floor(j/width))===1&&cost[j]!==Infinity)
          expected[i]=Math.min(expected[i],expected[j]+(cost[i]+cost[j])/2);
      }
      const r=analyzeAccessibility({width,height,cost,sources:[n-1,0]});expect(r.ok).toBe(true);if(!r.ok)continue;
      expect(r.distance).toEqual(expected);
      for(let i=0;i<n;i++)if(Number.isFinite(expected[i])){
        let j=i,steps=0;while(r.previous[j]!==-1){const p=r.previous[j];expect(r.distance[p]).toBeLessThan(r.distance[j]);expect(++steps).toBeLessThan(n);j=p;}
        expect(j).toBe(r.source[i]);
      }
    }
  });
  it('validates sources, bounds, blocked endpoints and diagonal costs',()=>{
    expect(analyzeAccessibility({width:1,height:1,cost:[1],sources:[]})).toEqual({ok:false,code:'INPUT'});
    expect(findLeastCostPath({width:1,height:1,cost:[Infinity],start:0,goal:0})).toEqual({ok:false,code:'INPUT'});
    expect(findLeastCostPath({width:2,height:2,cost:[1,1,1,1],start:0,goal:3,connectivity:8})).toEqual({ok:true,reachable:true,cost:Math.SQRT2,path:new Int32Array([0,3])});
    expect(buildMovementCosts({width:1,height:1,slope:[0],friction:[1000000],baseCost:2})).toEqual({ok:false,code:'LIMIT'});
  });
  it('known rivers: Strahler confluence and rainfall-weighted contributions',()=>{
    const r=analyzeRiverMetrics({width:3,height:3,downstream:[4,4,5,4,8,8,7,8,-1],runoff:[1,2,3,4,5,6,7,8,9]});
    expect(r).toEqual({ok:true,discharge:new Float64Array([1,2,3,4,12,9,7,15,45]),strahler:new Uint8Array([1,1,1,1,2,1,1,1,2])});
  });
  it('equal highest-order tributaries increase order only once; mask excludes nonchannels',()=>{
    const downstream=[4,4,5,4,8,8,7,8,-1];
    const r=analyzeRiverMetrics({width:3,height:3,downstream,channels:[0,0,0,0,1,1,0,1,1]});
    expect(r).toEqual({ok:true,discharge:new Float64Array([1,1,1,1,4,2,1,2,9]),strahler:new Uint8Array([0,0,0,0,1,1,0,1,2])});
  });
  it('rejects cycles, nonadjacent links, invalid masks and overflow',()=>{
    expect(analyzeRiverMetrics({width:2,height:1,downstream:[1,0]})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeRiverMetrics({width:3,height:1,downstream:[2,-1,-1]})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeRiverMetrics({width:2,height:1,downstream:[1,-1],channels:[1,0]})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeRiverMetrics({width:2,height:1,downstream:[1,-1],runoff:[Number.MAX_VALUE,Number.MAX_VALUE]})).toEqual({ok:false,code:'LIMIT'});
  });
});
