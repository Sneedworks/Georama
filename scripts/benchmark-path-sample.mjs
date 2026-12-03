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

const mods=await Promise.all(roots.map((_,i)=>load(i,'src/core/geometry/path.ts')));
for(const [name,points,spacing] of [
 ['short',[{x:0,y:0},{x:3,y:4}],1],
 ['straight-2001',[{x:0,y:0},{x:1000,y:0}],.5],
 ['straight-60001',[{x:0,y:0},{x:30000,y:0}],.5],
 ['zigzag-dense',Array.from({length:1000},(_,i)=>({x:i*3,y:i%2?1:0})),.1],
 ['zigzag-sparse',Array.from({length:3000},(_,i)=>({x:i*3,y:i%2?1:0})),4],
 ['duplicates',Array.from({length:1000},(_,i)=>({x:Math.floor(i/2)*3,y:0})),.1]
]) {
 const out=mods[0].samplePath(points,spacing,2);
 assert.ok(out.ok);
 measure(name,mods.map(m=>()=>m.samplePath(points,spacing,2)),json,{samples:out.samples.length,inputSha256:json({points,spacing})});
}
