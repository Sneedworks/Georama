// Fork-only paired synthetic benchmark. Node 22; no private data.
// Usage: node --expose-gc scripts/benchmark-paired-campaign.mjs KIND BASELINE CANDIDATE COHORT
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const [kind, baseline, candidate, cohort = '1'] = process.argv.slice(2);
const roots = [baseline, candidate];
const load = (i, file) => import(pathToFileURL(resolve(roots[i], file)).href);
const hash = b => createHash('sha256').update(b).digest('hex');
const json = x => hash(JSON.stringify(x));
const N = 51, WARM = 12;
// Exact binomial order-statistic interval for the population median under
// independent, continuous paired observations. Nominal 99%; no pooling of
// processes/hosts. Serial timing correlation can make nominal coverage optimistic.
function medianCI(values) {
  const x = [...values].sort((a,b)=>a-b), n=x.length;
  let p=2**(-n), cumulative=p, k=0;
  while(k+1 < Math.floor(n/2)) {
    const next=p*(n-k)/(k+1);
    if(2*(cumulative+next)>0.01) break;
    k++; p=next; cumulative+=p;
  }
  return {median:x[Math.floor(n/2)], low:x[k], high:x[n-k-1], coverage:1-2*cumulative};
}
function time(fn, count) {
  let out; const t=performance.now();
  for(let i=0;i<count;i++) out=fn();
  return {ms:(performance.now()-t)/count,out};
}
function measure(name, funcs, digest=json, extra={}) {
  const expected=digest(funcs[0]());
  assert.equal(digest(funcs[1]()),expected,name);
  for(let i=0;i<WARM;i++) { funcs[i%2](); funcs[1-i%2](); }
  // Match batch length across baseline/candidate, aiming for >= 8 ms.
  const probe=Math.min(time(funcs[0],3).ms,time(funcs[1],3).ms);
  const batch=Math.max(1,Math.min(256,Math.ceil(8/Math.max(probe,0.001))));
  const pairs=[];
  for(let i=0;i<N;i++) {
    const t=[0,0];
    for(const k of (i+Number(cohort))%2===0?[0,1]:[1,0]) {
      global.gc?.();
      const v=time(funcs[k],batch);
      assert.equal(digest(v.out),expected,name);
      t[k]=v.ms;
    }
    pairs.push(t);
  }
  const ratio=medianCI(pairs.map(([b,a])=>b/a));
  console.log('PAIRED '+JSON.stringify({kind,cohort,name,batch,pairs:N,baselineMs:medianCI(pairs.map(p=>p[0])).median,candidateMs:medianCI(pairs.map(p=>p[1])).median,speedup:ratio,sha256:expected,...extra,raw:pairs}));
}
console.log('HOST '+JSON.stringify({kind,cohort,node:process.version,platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,logical:cpus().length,pairs:N,warmup:WARM}));
function rng(seed) {return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}}
if(kind==='labels') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/labels/collision.ts')));
  for(const n of [32,1024,2048,3072,4096]) for(const shape of ['sparse','dense','mixed','stripes','cluster','outlier']) {
    const rnd=rng(0x7d263ed3+Number(cohort));
    const boxes=Array.from({length:n},(_,i)=>{
      if(shape==='dense') return {x:0,y:0,width:2,height:2};
      if(shape==='stripes') return {x:0,y:i*2,width:10000,height:2};
      if(shape==='mixed') return {x:rnd()*256,y:rnd()*256,width:1+rnd()*8,height:1+rnd()*8};
      if(shape==='cluster') return {x:rnd()*30,y:rnd()*30,width:1+rnd()*8,height:1+rnd()*8};
      if(shape==='outlier'&&i===n-1) return {x:1e200,y:-1e200,width:1e190,height:1e190};
      return {x:(i%64)*4,y:Math.floor(i/64)*4,width:2,height:2};
    });
    measure(shape+'-'+n,mods.map(m=>()=>m.selectNonOverlappingLabels(boxes)),json,{accepted:mods[0].selectNonOverlappingLabels(boxes).accepted?.length});
  }
} else if(kind==='fastlz') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/formats/gcpf.ts')));
  for(const length of [262144,4194304]) for(const shape of ['run','periodic','mixed','noise']) {
    const rnd=rng(0x7d263ed3+Number(cohort));
    const src=Uint8Array.from({length},(_,i)=>shape==='run'?42:shape==='periodic'?i%97:shape==='mixed'&&i%4096<3072?42:Math.floor(rnd()*256));
    const encoded=mods[0].encodeGcpf(src);
    const digest=r=>hash(r.payload);
    assert.equal(digest(mods[0].decodeGcpf(encoded)),hash(src));
    measure(shape+'-'+length,mods.map(m=>()=>m.decodeGcpf(encoded)),digest,{encoded:encoded.length});
  }
  // Isolate actual optimized operations in preallocated views; exact encoded
  // level-1 matches (264 bytes, repeated or disjoint) and overlap control.
  for(const shape of ['raw-run','raw-disjoint','raw-overlap']) {
    const prefix=shape==='raw-disjoint'?264:shape==='raw-overlap'?2:1;
    const bytes=Array.from({length:prefix},(_,i)=>i&255);
    const ins=[];
    for(let i=0;i<prefix;i+=32){const part=bytes.slice(i,i+32);ins.push(part.length-1,...part);}
    const distance=prefix-1;
    for(let i=0;i<4096;i++) ins.push(0xe0|(distance>>>8),255,distance&255);
    const src=Uint8Array.from(ins), len=prefix+264*4096, dsts=mods.map(()=>new Uint8Array(len));
    measure(shape,mods.map((m,i)=>()=>{assert.equal(m.fastlzDecompress(src,0,src.length,dsts[i],0,len),len);return dsts[i];}),hash);
  }
} else if(kind==='atlas') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/labels/frame.ts')));
  for(const n of [32,256,1024]) for(const shape of ['shared','unique','overflow']) {
    const opts={maxSide:shape==='unique'?1024:128,maxPages:1,padding:1};
    const frame=Array.from({length:n},(_,i)=>({id:String(i),items:Array.from({length:8},(_,j)=>({key:String(shape==='shared'?j:(i*4+j)%(shape==='overflow'?512:n*8)),width:8,height:8}))}));
    measure(shape+'-'+n,mods.map(m=>()=>m.placeFrame(frame,[],opts)));
  }
} else if(kind==='save') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/save/save-map.ts')));
  const io=await Promise.all(roots.map((_,i)=>load(i,'src/core/formats/wonderdraft-map-file.ts')));
  const model=await load(0,'src/core/formats/wonderdraft-map.ts'), fixture=await load(0,'tests/helpers/wd-synthetic.ts');
  for(const n of [2,128,1024]) for(const shape of ['unchanged','edit']) {
    const map=model.wdMapFromGd(fixture.makeSyntheticRoot());
    map.labels=Array.from({length:n},(_,i)=>({...map.labels[i%map.labels.length],text:'Synthetic '+i}));
    const bytes=io[0].writeWdMap(map);
    const inputs=io.map(x=>x.readWdMap(bytes));
    if(shape==='edit') for(const input of inputs) input.labels[0].text='Edited synthetic';
    const digest=r=>{assert.equal(r.ok,true,JSON.stringify(r));return hash(r.bytes);};
    measure(shape+'-'+n,mods.map((m,i)=>()=>m.saveMap(inputs[i],bytes)),digest);
  }
} else if(kind==='tiles') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/edit/tiles.ts')));
  const layers=await Promise.all(roots.map((_,i)=>load(i,'src/core/edit/layers.ts')));
  for(const side of [512,8192,16384]) for(const shape of ['empty','sparse','dense-index']) {
    const count=Math.ceil(side/128)**2, n=shape==='empty'?0:shape==='sparse'?Math.min(count,16):count;
    // Share an immutable synthetic tile so the benchmark isolates index
    // overhead, not dense pixel backing allocations.
    const tile=new Uint8Array(128*128).fill(7);
    const make=mods.map(m=>()=>{const grid=new m.TileGrid(side,side,1);for(let j=0;j<n;j++)m.setTile(grid,Math.floor(j*count/n),tile);return grid;});
    measure('create-'+shape+'-'+side,make,g=>String(g.tileBytes(0)?.[0]??0),{slots:count,populated:n});
    const stacks=layers.map((l,i)=>{const s=new l.EditLayerStack({width:side,height:side,channels:1,maxSteps:10,maxBytes:2**40});const g=s.layer(1).grid;for(let j=0;j<n;j++)mods[i].setTile(g,Math.floor(j*count/n),tile);return s;});
    measure('remove-undo-'+shape+'-'+side,stacks.map(s=>()=>{const r=s.removeLayer(1);const u=s.undo();return [r,u,s.layer(1)?.grid.tileBytes(0)?.[0]??0];}),json,{slots:count,populated:n});
  }
  // Skinny large index exercises partial edge and sparse snapshot without
  // allocating a full large-map raster; full snapshots always remain dense.
  const grids=mods.map(m=>{const g=new m.TileGrid(524287,1,1);const t=new Uint8Array(128*128).fill(3);m.setTile(g,4095,t);return g;});
  measure('partial-edge-snapshot',grids.map(g=>()=>g.snapshot()),hash);
} else throw Error('unknown kind');
