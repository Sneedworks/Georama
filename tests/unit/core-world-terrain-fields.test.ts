import {describe,it,expect} from 'vitest';
import {analyzeTerrainMorphology} from '../../src/core/terrain/morphology.ts';
import {labelTerrainComponents,terrainDistanceField} from '../../src/core/terrain/spatial-fields.ts';
describe('world terrain fields',()=>{
  it('known morphology: plane, edge derivatives, downhill direction and roughness',()=>{
    const r=analyzeTerrainMorphology({width:3,height:2,heights:[0,1,2,0,1,2]});
    expect(r.ok).toBe(true);if(!r.ok)return;
    for(const s of r.slope)expect(s).toBeCloseTo(Math.PI/4);
    for(const a of r.aspect)expect(a).toBeCloseTo(3*Math.PI/2);
    expect(r.ruggedness[0]).toBeCloseTo(Math.sqrt(2/3));
    expect(r.ruggedness[1]).toBeCloseTo(Math.sqrt(4/5));
  });
  it('flat and singleton axes have specified aspect and ruggedness',()=>{
    expect(analyzeTerrainMorphology({width:1,height:1,heights:[3]})).toEqual({ok:true,slope:new Float64Array([0]),aspect:new Float64Array([-1]),ruggedness:new Float64Array([0])});
    const r=analyzeTerrainMorphology({width:1,height:2,heights:[0,2],cellSizeY:2});
    expect(r.ok).toBe(true);if(r.ok){expect(r.aspect[0]).toBe(0);expect(r.slope[0]).toBeCloseTo(Math.PI/4);}
  });
  it('known components: diagonal connectivity and stable row-major IDs',()=>{
    const o={width:3,height:2,mask:[1,0,1,0,1,0]};
    expect(labelTerrainComponents(o)).toEqual({ok:true,labels:new Int32Array([0,-1,2,-1,4,-1]),sizes:new Uint32Array([1,0,1,0,1,0])});
    expect(labelTerrainComponents({...o,connectivity:8})).toEqual({ok:true,labels:new Int32Array([0,-1,0,-1,0,-1]),sizes:new Uint32Array([3,0,0,0,0,0])});
  });
  it('known distance: exact Euclidean distance to foreground, not chamfer',()=>{
    expect(terrainDistanceField({width:3,height:3,mask:[1,0,0,0,0,0,0,0,0]})).toEqual({ok:true,distance:new Float64Array([0,1,2,1,Math.sqrt(2),Math.sqrt(5),2,Math.sqrt(5),Math.sqrt(8)])});
  });
  it('distance matches brute-force nearest seed across seeded rectangular fields',()=>{
    let s=9123;
    for(let k=0;k<40;k++){
      const width=1+k%9,height=1+k%7,mask=Uint8Array.from({length:width*height},()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return Number(s%5===0);});
      const r=terrainDistanceField({width,height,mask});expect(r.ok).toBe(true);if(!r.ok)continue;
      for(let i=0;i<mask.length;i++){
        let d=Infinity;for(let j=0;j<mask.length;j++)if(mask[j])d=Math.min(d,(i%width-j%width)**2+(Math.floor(i/width)-Math.floor(j/width))**2);
        expect(r.distance[i]).toBe(Math.sqrt(d));
      }
    }
  });
  it('rejects invalid values and limits, represents absent features explicitly',()=>{
    expect(terrainDistanceField({width:2,height:1,mask:[0,0]})).toEqual({ok:true,distance:new Float64Array([Infinity,Infinity])});
    expect(labelTerrainComponents({width:1,height:1,mask:[2]})).toEqual({ok:false,code:'INPUT'});
    expect(terrainDistanceField({width:4097,height:1,mask:[]})).toEqual({ok:false,code:'LIMIT'});
    expect(analyzeTerrainMorphology({width:1,height:1,heights:[0],cellSizeX:0})).toEqual({ok:false,code:'INPUT'});
  });
});
