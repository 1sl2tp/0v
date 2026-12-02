// MEDIA-CACHE-FRAME-01: exact parent implementation, synthetic pixels only.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync('index.html','utf8'),boundary='const OwnerRuntime=Object.freeze(';
assert.equal(source.split(boundary).length,2);
const html=source.replace(boundary,'window.__frameOwner=MediaController;\n'+boundary);
const origin='https://1sl2tp.github.io/0v/';
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});
 try{for(const width of [320,375,390,430]){
  const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
  await page.route('**/*',r=>['data:','blob:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
  await page.route(origin,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  await page.goto(origin);await page.waitForFunction(()=>!!window.__frameOwner);
  const proof=await page.evaluate(async()=>{
   const M=window.__frameOwner,host=document.createElement('div'),frame=()=>new Promise(requestAnimationFrame);
   host.style.cssText='position:fixed;left:12px;top:0;width:calc(100vw - 24px);visibility:hidden;pointer-events:none;z-index:-1';document.body.append(host);
   const sizes={D:[80,160],N:[160,80],V:[96,96],U:[0,0]};
   const sample=(kind,id)=>{const [w,h]=sizes[kind];return {...M.sample(w||96,h||96),id,width:w||undefined,height:h||undefined}};
   let plans=0,cases=0,maxDrift=0,maxOverlap=0,maxOverflow=0,maxGapError=0;
   const rect=n=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,r.width,r.height]};
   const check=(ok,details)=>{if(!ok)throw Error(JSON.stringify(details))};
   const measure=(g,tiles)=>{
    const a=rect(g),t=tiles.map(rect);check(a[4]<=288.01&&t.every(r=>r[4]>0&&r[5]>0),{a,t});
    const over=Math.max(0,...t.flatMap(r=>[a[0]-r[0],a[1]-r[1],r[2]-a[2],r[3]-a[3]]));
    const overlap=Math.max(0,...t.flatMap((r,i)=>t.slice(i+1).map(q=>Math.min(Math.min(r[2],q[2])-Math.max(r[0],q[0]),Math.min(r[3],q[3])-Math.max(r[1],q[1])))));
    maxOverflow=Math.max(maxOverflow,over);maxOverlap=Math.max(maxOverlap,overlap);
    check(over<=1&&overlap<=1,{a,t,over,overlap});
    return t;
   };
   try{
    for(const pattern of ['D','N','V','U','DN','ND','DNV','NDV','DDNN','DNN','NDD','VDDN']){
     for(let n=1;n<=56;n++){
      const a=Array.from({length:n},(_,i)=>sample(pattern[i%pattern.length],i)),groups=M.stableAlbumPlan(a);
      check(groups.flatMap(x=>x.assets).every((x,i)=>x===a[i])&&groups.flatMap(x=>x.assets).length===n&&groups.every(x=>x.assets.length<=4),{pattern,n});plans++;
     }
    }
    for(const pattern of ['D','N','V','U','DD','NN','VV','DN','ND','DNN','NDD','DDN','NDV','DDNN','NDNV','NNNN','DDDD','VNVN']){
     const assets=Array.from(pattern,(k,i)=>sample(k,i)),p=M.stableFramePlan(assets),f=M.fixedGallery(assets,()=>{},true),box=document.createElement('div');
     box.dataset.liveFixedImage='true';box.dataset.mediaStableFrame='true';if(assets.length===1){box.dataset.liveSingleProfile=p.profiles[0].kind;box.style.setProperty('--single-media-ratio',String(p.ratios[0]))}
     box.append(f.grid);host.replaceChildren(box);await frame();
     const before=measure(f.grid,f.tiles);check(f.grid.dataset.mediaLayout===p.kind,{pattern,p});
     const style=getComputedStyle(f.grid);check(style.columnGap==='4px'&&style.rowGap==='4px',{pattern,gap:style.gap});
     if(assets.length===1){const expected=Math.min(p.profiles[0].width,host.clientWidth);check(Math.abs(before[0][4]-expected)<=1&&Math.abs(before[0][5]-expected/p.ratios[0])<=1,{pattern,before,expected,p});}
     for(const state of ['loading','error']){f.tiles.forEach(t=>M.fixedImageState(t,state));await frame();const after=measure(f.grid,f.tiles);maxDrift=Math.max(maxDrift,...before.flatMap((r,i)=>r.map((v,k)=>Math.abs(v-after[i][k]))));}
     f.tiles.forEach((t,i)=>M.fixedImageState(t,'ready',{...M.sample(assets[i].height||96,assets[i].width||96),lazy:false}));
     await Promise.all(f.tiles.map(t=>t.querySelector('img').decode()));await frame();const after=measure(f.grid,f.tiles);
     maxDrift=Math.max(maxDrift,...before.flatMap((r,i)=>r.map((v,k)=>Math.abs(v-after[i][k]))));
     check(f.tiles.every(t=>t.dataset.imageState==='ready'&&getComputedStyle(t.querySelector('img')).objectFit==='contain'),{pattern,states:f.tiles.map(t=>t.dataset.imageState)});
     if(p.kind==='pair'||p.kind==='quad'){for(let i=0;i+1<after.length;i+=2){const gap=Math.abs(after[i+1][0]-after[i][2]-4);maxGapError=Math.max(maxGapError,gap);check(gap<=1&&Math.abs(after[i][5]-after[i+1][5])<=1,{pattern,after,gap})}}
     if(p.kind==='lead-portrait')check(Math.abs(after[0][1]-after[1][1])<=1&&Math.abs(after[0][3]-after[2][3])<=1&&Math.abs(after[2][1]-after[1][3]-4)<=1,{pattern,after});
     cases++;
    }
    check(maxDrift<=1&&maxOverlap<=1&&maxOverflow<=1,{maxDrift,maxOverlap,maxOverflow});
    const bill=M.fixedGallery([{width:3,height:4}],()=>{},false);check(!bill.grid.dataset.mediaStableGrid&&bill.tiles[0].style.getPropertyValue('--ratio')==='0.75','bill isolation');
    return {plans,cases,maxDrift,maxOverlap,maxOverflow,maxGapError,billSeparate:true};
   }finally{host.remove()}
  });assert.equal(proof.plans,672);assert.equal(proof.cases,18);console.log('MEDIA-CACHE-FRAME-01',engine.name(),width,JSON.stringify(proof));await page.close();
 }}finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
