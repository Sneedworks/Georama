import {describe,it,expect} from 'vitest';
import {computeTerrainViewshed} from '../../src/core/terrain/viewshed.ts';
import {modelTerrainClimate} from '../../src/core/terrain/climate.ts';
import {analyzeSettlementSuitability} from '../../src/core/terrain/settlement.ts';
import {analyzeTerrainMorphology} from '../../src/core/terrain/morphology.ts';
import {terrainDistanceField} from '../../src/core/terrain/spatial-fields.ts';
import {buildMovementCosts} from '../../src/core/terrain/movement.ts';
import {analyzeAccessibility} from '../../src/core/terrain/routing.ts';
import {accumulateTerrainFlow} from '../../src/core/terrain/flow.ts';
import {analyzeRiverMetrics} from '../../src/core/terrain/river-metrics.ts';
describe('world terrain scenario models',()=>{
  it('known viewshed: a ridge blocks the far sample; elevation can clear it',()=>{
    const o={width:4,height:1,heights:[0,3,0,0],observer:0,radius:3};
    expect(computeTerrainViewshed({...o,observerHeight:1})).toEqual({ok:true,visible:new Uint8Array([1,1,0,0])});
    expect(computeTerrainViewshed({...o,observerHeight:6})).toEqual({ok:true,visible:new Uint8Array([1,1,1,1])});
  });
  it('flat surface is visible within a Euclidean circle and tangent rays are visible',()=>{
    const r=computeTerrainViewshed({width:3,height:3,heights:new Float64Array(9),observer:4,radius:1});
    expect(r).toEqual({ok:true,visible:new Uint8Array([0,1,0,1,1,1,0,1,0])});
    expect(computeTerrainViewshed({width:3,height:1,heights:[0,1,2],observer:0,radius:2})).toEqual({ok:true,visible:new Uint8Array([1,1,1])});
  });
  it('validates viewshed radius, observer and offsets',()=>{
    const o={width:1,height:1,heights:[0],observer:0,radius:1};
    expect(computeTerrainViewshed({...o,radius:129})).toEqual({ok:false,code:'LIMIT'});
    expect(computeTerrainViewshed({...o,observer:1})).toEqual({ok:false,code:'INPUT'});
    expect(computeTerrainViewshed({...o,targetHeight:-1})).toEqual({ok:false,code:'INPUT'});
  });
  const climate={width:3,height:1,heights:[0,1,1],latitude:[0,0,90],equatorTemperature:30,polarCooling:40,lapseRate:2,wind:'east' as const,incomingMoisture:1,backgroundFraction:.1,upliftFractionPerUnit:.2};
  it('known climate: latitude and lapse cooling; upslope rain and leeward moisture depletion',()=>{
    const r=modelTerrainClimate(climate);expect(r.ok).toBe(true);if(!r.ok)return;
    expect(r.temperature).toEqual(new Float64Array([30,28,-12]));
    expect(r.precipitation[0]).toBeCloseTo(.1);expect(r.precipitation[1]).toBeCloseTo(.27);expect(r.precipitation[2]).toBeCloseTo(.063);
    expect(r.precipitation.reduce((s,v)=>s+v,0)+r.remainingMoisture[2]).toBeCloseTo(1);
  });
  it('cardinal wind reversal changes rain-shadow pattern; each transect conserves moisture',()=>{
    const east=modelTerrainClimate(climate),west=modelTerrainClimate({...climate,wind:'west'});
    expect(east.ok&&west.ok).toBe(true);if(!east.ok||!west.ok)return;
    expect(east.precipitation[1]).toBeGreaterThan(west.precipitation[1]);
    expect(west.precipitation.reduce((s,v)=>s+v,0)+west.remainingMoisture[0]).toBeCloseTo(1);
    const south=modelTerrainClimate({...climate,width:1,height:3,wind:'south'});expect(south).toEqual(east);
  });
  it('rejects invalid climate inputs and nonrepresentable temperature',()=>{
    expect(modelTerrainClimate({...climate,latitude:[0,0,91]})).toEqual({ok:false,code:'INPUT'});
    expect(modelTerrainClimate({...climate,backgroundFraction:2})).toEqual({ok:false,code:'INPUT'});
    expect(modelTerrainClimate({...climate,heights:[0,Number.MAX_VALUE,0]})).toEqual({ok:false,code:'LIMIT'});
  });
  it('known settlement: weighted preferences, exclusions and unreachable distance',()=>{
    const r=analyzeSettlementSuitability({width:4,height:1,excluded:[0,0,0,1],factors:[
      {values:[0,1,Infinity,0],low:0,high:2,weight:3,prefer:'lower'},
      {values:[0,1,1,1],low:0,high:1,weight:1,prefer:'higher'}
    ]});
    expect(r).toEqual({ok:true,score:new Float64Array([.75,.625,.25,0]),eligible:new Uint8Array([1,1,1,0])});
  });
  it('rejects malformed or contradictory suitability factors',()=>{
    const f={values:[Infinity],low:0,high:1,weight:1,prefer:'higher' as const};
    expect(analyzeSettlementSuitability({width:1,height:1,factors:[f]})).toEqual({ok:false,code:'INPUT'});
    expect(analyzeSettlementSuitability({width:1,height:1,factors:[{...f,values:[0],weight:0}]})).toEqual({ok:false,code:'INPUT'});
  });
  it('composes terrain, runoff, access and suitability without editing source data',()=>{
    const width=5,height=3,heights=Object.freeze([0,0,4,0,0,0,0,4,0,0,0,0,4,0,0]),n=width*height;
    const geometry=analyzeTerrainMorphology({width,height,heights});const distance=terrainDistanceField({width,height,mask:Array.from({length:n},(_,i)=>Number(i%width===0))});
    const flow=accumulateTerrainFlow({width,height,heights});
    const weather=modelTerrainClimate({...climate,width,height,heights,latitude:new Float64Array(n)});
    if(!geometry.ok||!distance.ok||!flow.ok||!weather.ok)throw Error('invalid fixture');
    const rivers=analyzeRiverMetrics({width,height,downstream:flow.downstream,runoff:weather.precipitation});
    const move=buildMovementCosts({width,height,slope:geometry.slope,blocked:Array.from({length:n},(_,i)=>Number(i%width===2))});
    if(!rivers.ok||!move.ok)throw Error('invalid derived field');
    const access=analyzeAccessibility({width,height,cost:move.cost,sources:[0]});
    if(!access.ok)throw Error('invalid access field');
    const fit=analyzeSettlementSuitability({width,height,excluded:Array.from({length:n},(_,i)=>Number(!Number.isFinite(access.distance[i]))),factors:[
      {values:distance.distance,low:0,high:4,weight:1,prefer:'lower'},
      {values:access.distance,low:0,high:12,weight:1,prefer:'lower'}
    ]});
    expect(fit.ok).toBe(true);if(!fit.ok)return;
    expect(fit.score[0]).toBe(1);expect(fit.eligible[4]).toBe(0);
    expect(access.distance[4]).toBe(Infinity);
    let sinks=0;for(let i=0;i<n;i++)if(flow.downstream[i]===-1)sinks+=rivers.discharge[i];
    expect(sinks).toBeCloseTo(weather.precipitation.reduce((s,v)=>s+v,0));
    expect(heights[2]).toBe(4);
  });
});
