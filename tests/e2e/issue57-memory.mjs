// Issue #57: measurement only. Linux /proc, unmodified viewer + launcher.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { launchApp, targetAt, connect } from './issue57-mesa-harness.mjs';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';
import { wdMapFromGd } from '../../src/core/formats/wonderdraft-map.ts';
import { writeWdMap, validateWdMap, readWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { buildFirstLightLayers } from '../../src/core/firstlight/layers.ts';
import { thresholdFromWaterLevel } from '../../src/renderer/render/compose/classify.ts';

const require = createRequire(import.meta.url);
const diagnosticFlags=['--ignore-gpu-blocklist','--use-gl=angle','--use-angle=gl'];
const mode=process.argv[2], side=Number(process.argv[3]), file=process.argv[4];
function emit(kind,data) { console.log(kind+' '+JSON.stringify(data)); }
function fixture(n) {
  const map=wdMapFromGd(makeSyntheticRoot({gridNull:true,scaleNull:true}));
  map.mapWidth=n; map.mapHeight=n; map.waterLevel=0.5;
  map.labels=[]; map.symbols=[]; map.paths=[]; map.boxes=[]; map.territories.territories=[];
  for(const key of ['mask','ground','waterTint']) {
    const data=new Uint8Array(n*n*4);
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
      const i=(y*n+x)*4;
      if(key==='mask') { data[i+3]=x<n/2?255:0; }
      else if(key==='ground') { data[i]=91; data[i+1]=130; data[i+2]=72; data[i+3]=255; }
      else { data[i]=30; data[i+1]=65; data[i+2]=125; data[i+3]=80; }
    }
    Object.assign(map[key],{width:n,height:n,data});
  }
  assert.deepEqual(validateWdMap(map),[]);
  return map;
}
if(mode==='fixture') {
  assert.ok([1024,4096].includes(side));
  const map=fixture(side);
  const bytes=writeWdMap(map);
  await writeFile(file,bytes);
  emit('FIXTURE',{side,compressedBytes:bytes.byteLength,sourceRasterBytes:3*side*side*4});
} else if(mode==='builder') {
  const map=readWdMap(fs.readFileSync(file));
  assert.deepEqual(validateWdMap(map),[]);
  global.gc?.();
  const before=process.memoryUsage(), beforeHwm=process.resourceUsage().maxRSS;
  const verdict=thresholdFromWaterLevel(map.waterLevel); assert.ok(verdict.ok);
  const t=performance.now();
  const built=buildFirstLightLayers({mask:map.mask,ground:map.ground,tint:map.waterTint,threshold:verdict.threshold,x0:0,y0:0,width:side,height:side});
  const after=process.memoryUsage(), afterHwm=process.resourceUsage().maxRSS;
  emit('BUILDER',{side,node:process.version,before,after,beforeHwmKiB:beforeHwm,afterHwmKiB:afterHwm,elapsedMs:performance.now()-t,outputBytes:[built.mask.data.byteLength,built.ground.data.byteLength,built.water.data.byteLength],stats:built.stats});
} else if(mode==='viewer') {
  assert.equal(process.platform,'linux');
  assert.ok([0,1024,4096].includes(side));
  process.env.GEORAMA_VIEWER='1'; process.env.GEORAMA_VIEWER_MAP=side?file:'';
  for(const k of ['GEORAMA_VIEWER_BOX','GEORAMA_VIEWER_LABEL','GEORAMA_VIEWER_LABELCACHE']) delete process.env[k];
  let app, timer, samples=0, peakSum=0, lastSample=0, maxGap=0;
  const seen=new Map();
  function sample() {
    const now=performance.now();
    if(lastSample) maxGap=Math.max(maxGap,now-lastSample);
    lastSample=now; samples++;
    let sum=0;
    for(const entry of fs.readdirSync('/proc')) {
      if(!/^\d+$/.test(entry))continue;
      try {
        const stat=fs.readFileSync('/proc/'+entry+'/stat','utf8');
        const parts=stat.slice(stat.lastIndexOf(')')+2).split(' ');
        if(Number(parts[2])!==app.child.pid)continue; // process group, not global machine
        const status=fs.readFileSync('/proc/'+entry+'/status','utf8');
        const args=fs.readFileSync('/proc/'+entry+'/cmdline','utf8').split('\0');
        const kind=args.find(x=>x.startsWith('--type='))?.slice(7)??(Number(entry)===app.child.pid?'launcher':'browser');
        const rss=Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]??0);
        const hwm=Number(status.match(/^VmHWM:\s+(\d+)/m)?.[1]??0);
        if(!rss||!hwm)continue;
        sum+=rss;
        const key=entry+':'+parts[19]; // PID + starttime
        const prior=seen.get(key);
        seen.set(key,{kind,peakKiB:Math.max(hwm,prior?.peakKiB??0),rssKiB:rss});
      }catch(e){if(!['ENOENT','ESRCH','EACCES','EPERM'].includes(e.code))throw e;}
    }
    peakSum=Math.max(peakSum,sum);
  }
  const start=performance.now();
  try {
    app=await launchApp();
    sample(); timer=setInterval(sample,50);
    const target=await targetAt(app.rendererPort,t=>t.type==='page'&&t.url.startsWith('georama://app/'),app.child);
    const page=await connect(target.webSocketDebuggerUrl,app.connections);
    await page.send('Runtime.enable');
    const deadline=Date.now()+240000;
    let state, paint;
    while(Date.now()<deadline) {
      state=await page.evaluate('window.__viewerState?.() ?? {loaded:false}',120000);
      if(!side && state.phase==='ready')break;
      if(side && state.loaded && state.mapW===side && state.mapH===side) {
        // Tiny readback only: no PNG export, no full canvas allocation.
        paint=await page.evaluate(`(() => {
          const c=document.querySelector('canvas.view'), ctx=c?.getContext('2d');
          if(!ctx||!c.width||!c.height)return false;
          const a=ctx.getImageData(Math.floor(c.width*.4),Math.floor(c.height*.5),1,1).data;
          const b=ctx.getImageData(Math.floor(c.width*.6),Math.floor(c.height*.5),1,1).data;
          return a[3]===255&&b[3]===255&&(a[0]!==b[0]||a[1]!==b[1]||a[2]!==b[2]);
        })()`,120000);
        if(paint)break;
      }
      if(state.phase?.startsWith('gl-failed')||/^(open |decode |layers |draw |harness open)/.test(state.status??'')) throw Error(JSON.stringify(state));
      await delay(50);
    }
    if(side)assert.ok(state?.loaded&&state.mapW===side&&state.mapH===side&&paint,JSON.stringify(state));
    else {assert.equal(state?.phase,'ready'); await delay(1000);}
    sample(); clearInterval(timer); timer=undefined;
    const records=[...seen.values()];
    const renderer=records.filter(x=>x.kind==='renderer');
    assert.equal(renderer.length,1,'expected exactly one observed renderer process');
    // Browser-level GPU description after measurement window; not a VRAM measurement.
    const version=await (await fetch('http://127.0.0.1:'+app.rendererPort+'/json/version')).json();
    let gpu;
    if(version.webSocketDebuggerUrl) {
      const browser=await connect(version.webSocketDebuggerUrl,app.connections);
      const info=await browser.send('SystemInfo.getInfo').catch(()=>null);
      gpu=info?.gpu?.auxAttributes?.glRenderer??null;
    }
    emit('VIEWER',{side,trial:process.argv[5],diagnosticFlags,node:process.version,electron:require('electron/package.json').version,browser:version.Browser,gpu,elapsedMs:performance.now()-start,samples,maxGapMs:maxGap,rendererPeakKiB:renderer[0].peakKiB,rendererFinalKiB:renderer[0].rssKiB,groupSampledSumRssPeakKiB:peakSum,records,state:{loaded:state.loaded,mapW:state.mapW,mapH:state.mapH,width:state.width,height:state.height},paint:!!paint});
  } finally {if(timer)clearInterval(timer);if(app)await app.shutdown();}
} else throw Error('usage: fixture|builder|viewer side file [trial]');
