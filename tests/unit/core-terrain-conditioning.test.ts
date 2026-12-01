import { describe, expect, it } from 'vitest';
import { conditionTerrainDepressions } from '../../src/core/terrain/depressions.ts';
import { classifyTerrainBiomes } from '../../src/core/terrain/biomes.ts';

describe('D4 experimental depression conditioning',()=>{
  it('known depression answer: raises a closed pit to its lowest spill and routes to the boundary',()=>{
    const heights=Object.freeze([5,5,5,5,0,5,5,5,5]);
    const r=conditionTerrainDepressions({width:3,height:3,heights});
    expect(r).toEqual({ok:true,filled:new Float64Array(9).fill(5),
      downstream:new Int32Array([-1,-1,-1,-1,0,-1,-1,-1,-1]),
      accumulation:new Uint32Array([2,1,1,1,1,1,1,1,1]),
      lake:new Int32Array([-1,-1,-1,-1,4,-1,-1,-1,-1])});
    expect(heights[4]).toBe(0);
  });
  it('uses the lowest accessible spill, not the highest rim',()=>{
    const r=conditionTerrainDepressions({width:3,height:3,heights:[9,3,9,9,0,9,9,9,9]});
    expect(r.ok).toBe(true);
    if(r.ok){expect(r.filled[4]).toBe(3);expect(r.downstream[4]).toBe(1);}
  });
  it('separates disconnected raised cells but groups diagonal equal-spill cells',()=>{
    const heights=new Float64Array(7*5).fill(5);
    heights[8]=0;heights[16]=1;heights[12]=2;
    const r=conditionTerrainDepressions({width:7,height:5,heights});
    expect(r.ok).toBe(true);
    if(r.ok){expect(r.lake[8]).toBe(8);expect(r.lake[16]).toBe(8);expect(r.lake[12]).toBe(12);expect(r.lake[9]).toBe(-1);}
  });
  it('agrees with an independent minimax relaxation oracle on seeded small grids',()=>{
    let seed=127;
    for(let trial=0;trial<40;trial++){
      const width=7,height=5,n=width*height;
      const heights=Float64Array.from({length:n},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%12;});
      const boundary=(i:number)=>i%width===0||i%width===width-1||Math.floor(i/width)===0||Math.floor(i/width)===height-1;
      const near=(i:number,j:number)=>i!==j&&Math.abs(i%width-j%width)<=1&&Math.abs(Math.floor(i/width)-Math.floor(j/width))<=1;
      const expected=Float64Array.from(heights,(h,i)=>boundary(i)?h:Infinity);
      // Repeated Bellman relaxation of the minimum possible maximum elevation along a path to an edge.
      for(let pass=0;pass<n;pass++)for(let i=0;i<n;i++)if(!boundary(i))
        for(let j=0;j<n;j++)if(near(i,j))expected[i]=Math.min(expected[i],Math.max(heights[i],expected[j]));
      const r=conditionTerrainDepressions({width,height,heights});
      expect(r.ok).toBe(true);
      if(!r.ok)continue;
      expect(r.filled).toEqual(expected);
      let total=0;
      const accumulation=new Uint32Array(n);
      for(let i=0;i<n;i++){
        let j=i,steps=0;
        for(;;){
          accumulation[j]++;
          const p=r.downstream[j];
          if(p===-1){expect(boundary(j)).toBe(true);break;}
          expect(near(j,p)).toBe(true);expect(r.filled[p]).toBeLessThanOrEqual(r.filled[j]);
          expect(++steps).toBeLessThan(n);j=p;
        }
        if(r.downstream[i]===-1)total+=r.accumulation[i];
      }
      expect(total).toBe(n);expect(r.accumulation).toEqual(accumulation);
    }
  });
  it('keeps singleton axes open and rejects malformed/oversized grids',()=>{
    expect(conditionTerrainDepressions({width:3,height:1,heights:[5,0,5]})).toEqual({ok:true,filled:new Float64Array([5,0,5]),downstream:new Int32Array(3).fill(-1),accumulation:new Uint32Array(3).fill(1),lake:new Int32Array(3).fill(-1)});
    expect(conditionTerrainDepressions({width:1,height:1,heights:[NaN]})).toEqual({ok:false,code:'INPUT'});
    expect(conditionTerrainDepressions({width:4097,height:1,heights:[]})).toEqual({ok:false,code:'LIMIT'});
  });
});
describe('D4 experimental biome rules',()=>{
  it('known biome answer: caller rules match in order with inclusive limits and unmatched zero',()=>{
    const r=classifyTerrainBiomes({width:5,height:1,heights:[100,100,100,2000,5],latitude:[70,0,0,-30,0],moisture:[.1,.8,.2,.9,.4],rules:[
      {id:1,minLatitude:70},{id:2,minElevation:1000},{id:3,minElevation:100,minMoisture:.8},{id:4,minElevation:100,maxMoisture:.2}
    ]});
    expect(r).toEqual({ok:true,ids:new Uint16Array([1,3,4,2,0])});
  });
  it('uses first match, supports signed latitude, and does not assume a climate model',()=>{
    expect(classifyTerrainBiomes({width:2,height:1,heights:[0,0],latitude:[-50,50],rules:[{id:7,maxLatitude:-50},{id:9},{id:10}]}))
      .toEqual({ok:true,ids:new Uint16Array([7,9])});
  });
  it('requires supplied moisture for moisture rules and checks all fields',()=>{
    const base={width:1,height:1,heights:[0],latitude:[0],rules:[{id:1}]};
    for(const options of [{...base,latitude:[91]},{...base,latitude:[NaN]},{...base,moisture:[2]},
      {...base,rules:[{id:0}]},{...base,rules:[{id:1,minMoisture:.1}]},{...base,rules:[{id:1,minElevation:3,maxElevation:2}]}])
      expect(classifyTerrainBiomes(options)).toEqual({ok:false,code:'INPUT'});
    expect(classifyTerrainBiomes({...base,rules:Array.from({length:33},()=>({id:1}))})).toEqual({ok:false,code:'LIMIT'});
  });
});
