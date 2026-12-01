import { describe, expect, it } from 'vitest';
import { analyzeTerrainDrainage } from '../../src/core/terrain/drainage.ts';
import { computeHillshade } from '../../src/core/terrain/hillshade.ts';
import { extractTerrainContours } from '../../src/core/terrain/contours.ts';

describe('D4 drainage', () => {
  it('known drainage answer: channels connect through confluences and share terminal outlets', () => {
    const heights = Object.freeze([9,8,7,8,5,4,7,4,0]);
    const r = analyzeTerrainDrainage({ width:3,height:3,heights,minContributingCells:2 });
    expect(r).toEqual({ok:true,downstream:new Int32Array([4,4,5,4,8,8,7,8,-1]),
      accumulation:new Uint32Array([1,1,1,1,4,2,1,2,9]),rivers:new Uint8Array([0,0,0,0,1,1,0,1,1]),
      outlet:new Int32Array(9).fill(8)});
  });
  it('preserves independent flat sinks and allows a threshold above the grid size',()=>{
    expect(analyzeTerrainDrainage({width:2,height:2,heights:[1,1,1,1],minContributingCells:5}))
      .toEqual({ok:true,downstream:new Int32Array(4).fill(-1),accumulation:new Uint32Array(4).fill(1),rivers:new Uint8Array(4),outlet:new Int32Array([0,1,2,3])});
  });
  it('matches a literal downstream walk on randomized grids',()=>{
    let seed=123;
    for(let k=0;k<30;k++){
      const heights=Float64Array.from({length:63},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%17;});
      const r=analyzeTerrainDrainage({width:9,height:7,heights,minContributingCells:3});
      expect(r.ok).toBe(true);
      if(!r.ok)continue;
      for(let i=0;i<heights.length;i++){
        let j=i;while(r.downstream[j]!==-1)j=r.downstream[j];
        expect(r.outlet[i]).toBe(j);
        if(r.rivers[i]&&r.downstream[i]!==-1)expect(r.rivers[r.downstream[i]]).toBe(1);
      }
    }
  });
  it('rejects invalid thresholds, malformed grids and limits',()=>{
    expect(analyzeTerrainDrainage({width:1,height:1,heights:[0],minContributingCells:0})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeTerrainDrainage({width:2,height:1,heights:[0],minContributingCells:1})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeTerrainDrainage({width:4097,height:1,heights:[],minContributingCells:1})).toEqual({ok:false,code:'LIMIT'});
  });
});
describe('D4 hillshade',()=>{
  it('known hillshade answer: planar gradient gives identical interior and boundary lighting',()=>{
    const options={width:3,height:2,heights:[0,1,2,0,1,2],light:[-1,0,1] as const};
    expect(computeHillshade(options)).toEqual({ok:true,intensity:new Uint8Array(6).fill(255)});
    expect(computeHillshade({...options,light:[1,0,1]})).toEqual({ok:true,intensity:new Uint8Array(6)});
    expect(computeHillshade({...options,verticalScale:0,light:[0,0,1]})).toEqual({ok:true,intensity:new Uint8Array(6).fill(255)});
  });
  it('respects non-square cell spacing and singleton axes',()=>{
    expect(computeHillshade({width:1,height:3,heights:[0,2,4],cellSizeY:2,light:[0,-1,1]}))
      .toEqual({ok:true,intensity:new Uint8Array(3).fill(255)});
    expect(computeHillshade({width:1,height:1,heights:[1],light:[1,0,1]}))
      .toEqual({ok:true,intensity:new Uint8Array([180])});
  });
  it('rejects malformed vectors, invalid spacing and overflowing gradients',()=>{
    const base={width:1,height:1,heights:[0],light:[0,0,1] as const};
    expect(computeHillshade({...base,light:[0,0,0]})).toEqual({ok:false,code:'INPUT'});
    expect(computeHillshade({...base,light:[0,0,-1]})).toEqual({ok:false,code:'INPUT'});
    expect(computeHillshade({...base,cellSizeX:0})).toEqual({ok:false,code:'INPUT'});
    expect(computeHillshade({...base,width:2,heights:[-Number.MAX_VALUE,Number.MAX_VALUE]})).toEqual({ok:false,code:'LIMIT'});
  });
});
describe('D4 contours',()=>{
  it('known contour answer: a planar field produces exactly joined segments',()=>{
    expect(extractTerrainContours({width:3,height:2,heights:[0,0,0,2,2,2],level:1}))
      .toEqual({ok:true,segments:new Float64Array([1,0.5,0,0.5,2,0.5,1,0.5])});
  });
  it('resolves both saddle signs and exact ties deterministically',()=>{
    const r=(h:number[])=>extractTerrainContours({width:2,height:2,heights:h,level:0});
    expect(r([1,-1,-1,1])).toEqual({ok:true,segments:new Float64Array([.5,0,1,.5,.5,1,0,.5])});
    const low=r([1,-2,-2,1]);expect(low.ok).toBe(true);
    if(low.ok){expect(low.segments[0]).toBeCloseTo(1/3);expect(low.segments[2]).toBe(0);expect(low.segments[3]).toBeCloseTo(1/3);}
  });
  it('suppresses zero-length exact-level points and constant plateaus',()=>{
    for(const heights of [[0,0,0,0],[0,-1,-1,-1]])expect(extractTerrainContours({width:2,height:2,heights,level:0}))
      .toEqual({ok:true,segments:new Float64Array()});
  });
  it('validates limits before publishing output',()=>{
    expect(extractTerrainContours({width:2,height:2,heights:[1,-1,-1,1],level:0,maxSegments:1})).toEqual({ok:false,code:'LIMIT'});
    expect(extractTerrainContours({width:2,height:2,heights:[0,1,2,3],level:NaN})).toEqual({ok:false,code:'INPUT'});
    expect(extractTerrainContours({width:1,height:1,heights:[0],level:0})).toEqual({ok:true,segments:new Float64Array()});
  });
});
