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

if(kind==='png') {
  const {deflateSync,crc32,constants}=await import('node:zlib');
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/assets/png-pixels.ts')));
  const chunk=(type,bytes)=>{
    const out=Buffer.alloc(12+bytes.length);
    out.writeUInt32BE(bytes.length);out.write(type,4,'ascii');out.set(bytes,8);
    out.writeUInt32BE(crc32(out.subarray(4,8+bytes.length))>>>0,8+bytes.length);
    return out;
  };
  for(const [side,shape] of [[16,'constant'],[64,'noise'],[256,'constant'],[256,'periodic'],[256,'mixed'],[256,'huffman'],[256,'fixed'],[256,'stored'],[1024,'constant'],[1024,'periodic'],[1024,'mixed'],[1024,'noise']]){
    const rnd=rng(0x74d6be31+Number(cohort)),stride=4*side;
    const rgba=Uint8Array.from({length:side*stride},(_,i)=>
      shape==='constant'?0:shape==='periodic'||shape==='fixed'?i%13:
      shape==='mixed'&&i%4096<3072?41:Math.floor(rnd()*256));
    const raw=new Uint8Array(side*(stride+1));
    for(let y=0;y<side;y++)raw.set(rgba.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
    const header=Buffer.alloc(13);header.writeUInt32BE(side);header.writeUInt32BE(side,4);header[8]=8;header[9]=6;
    const stream=deflateSync(raw,{level:shape==='stored'?0:6,strategy:shape==='fixed'?constants.Z_FIXED:shape==='huffman'?constants.Z_HUFFMAN_ONLY:constants.Z_DEFAULT_STRATEGY});
    const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',stream.subarray(0,Math.floor(stream.length/2))),chunk('IDAT',stream.subarray(Math.floor(stream.length/2))),chunk('IEND',new Uint8Array())]);
    const digest=r=>{assert.equal(r.width,side);assert.equal(r.height,side);return hash(r.rgba)};
    assert.equal(digest(mods[0].decodePngRgba8(png)),hash(rgba));
    measure(shape+'-'+side,mods.map(m=>()=>m.decodePngRgba8(png)),digest,{bytes:png.length});
  }
} else if(kind==='brush') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/edit/stroke-geometry.ts')));
  for(const [shape,radius,points,width,height] of [
    ['single-1',1,[{x:100,y:100}],1024,1024],
    ['single-32',32,[{x:100,y:100}],1024,1024],
    ['short-4',4,[{x:100,y:100},{x:120,y:106}],1024,1024],
    ['horizontal-16',16,[{x:100,y:100},{x:650,y:100}],1024,1024],
    ['diagonal-32',32,[{x:100,y:100},{x:650,y:650}],1024,1024],
    ['clipped-16',16,[{x:-100,y:0},{x:600,y:0}],1024,1024],
    ['repeated-8',8,Array.from({length:100},(_,i)=>({x:i%2?100:180,y:90})),1024,1024],
    ['sparse-bounds-1',1,[{x:0,y:0},{x:15000,y:15000}],16384,16384],
    ['huge-3',3,[{x:2**39,y:2**39},{x:2**39+120,y:2**39}],2**40,2**40]
  ]) {
    const input={width,height,radius,points};
    const out=mods[0].strokeCells(input);
    assert.ok(out.ok,shape);
    measure(shape,mods.map(m=>()=>m.strokeCells(input)),json,{cells:out.value.length});
  }
} else if(kind==='jfa') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/sdf/jfa.ts')));
  const digest=r=>{assert.ok(r.ok);return hash(Buffer.concat([Buffer.from(r.seeds.buffer,r.seeds.byteOffset,r.seeds.byteLength),Buffer.from(r.outline)]));};
  for(const [width,height,shape] of [[32,32,'island'],[128,128,'half'],[256,256,'half'],[256,256,'island'],[256,256,'noise'],[256,256,'checker'],[256,256,'uniform'],[257,129,'noise'],[512,512,'half'],[512,512,'noise']]){
    const rnd=rng(0x61f5bc29+Number(cohort));
    const land=Uint8Array.from({length:width*height},(_,i)=>{
      const x=i%width,y=Math.floor(i/width);
      return shape==='uniform'?0:shape==='half'?Number(x<width/2):shape==='checker'?(x+y)&1:shape==='noise'?Number(rnd()<0.25):Number(x===Math.floor(width/2)&&y===Math.floor(height/2));
    });
    measure(shape+'-'+width+'x'+height,mods.map(m=>()=>m.jumpFloodReference({width,height,land})),digest);
  }
} else if(kind==='history') {
  const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/edit/bus.ts')));
  for(const [cap,shape] of [[20,'evict'],[200,'evict'],[2000,'evict'],[20000,'evict'],[200,'undo-redo'],[20000,'undo-redo'],[200,'byte-cap']]){
    const count=Math.max(5000,cap*2);
    const make=m=>()=>{
      let value=0;
      const bus=new m.CommandBus({maxSteps:cap,maxBytes:shape==='byte-cap'?17:Number.MAX_SAFE_INTEGER});
      const command={label:'synthetic',bytes:1,apply(){value++;},revert(){value--;}};
      for(let i=0;i<count;i++)bus.execute(command);
      const before=bus.stats();
      if(shape==='undo-redo'){while(bus.canUndo())bus.undo();while(bus.canRedo())bus.redo();}
      else {bus.undo();bus.redo();}
      return {value,before,after:bus.stats(),undo:bus.canUndo(),redo:bus.canRedo()};
    };
    measure(shape+'-'+cap,mods.map(make),json,{count});
  }
} else throw Error('unknown kind');
