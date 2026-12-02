// MEDIA-PARENT-01 C1 E3d: intercepted live delta RPC and actual history button.
const fs=require('node:fs'),assert=require('node:assert/strict');
const origin='https://1sl2tp.github.io/0v/';
const admin='00000000-0000-4000-8000-000000000001',peer='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001';
const ids=Array.from({length:56},(_,i)=>'40000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
function fixture(admin,peer,room,ids,party){
 const at=i=>new Date(Date.UTC(2026,10,27,2,0,i)).toISOString();
 const messages=ids.map((id,i)=>({id,conversation_id:room,sender_account_id:party==='A'?peer:admin,created_at:at(i),body:''}));
 const assets=ids.map((id,i)=>({id:'50000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),message_id:id,kind:'image',mime_type:'image/png',storage_key:'fixture/image'+i+'.png',width_px:i%2?64:32,height_px:i%2?32:64,sort_index:0}));
 const f=window.fixtureDeltaMedia={limits:[],legacy:0,downloads:0,count:messages.length,metaMode:'original'};
 const section=(rows,known={})=>{const entries=rows.map(row=>({id:row.id,row,rev:row.id.replace(/-/g,'').padStart(63,'0')+(row.id===assets[0].id&&f.metaMode!=='original'?(f.metaMode==='missing'?'1':'2'):'0')}));return {revisions:Object.fromEntries(entries.map(x=>[x.id,x.rev])),upserts:entries.filter(x=>known[x.id]!==x.rev)}};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin}}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(_type,_filter,callback){f.wake=callback;return this},subscribe(){return this}}},removeChannel(){},storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {async info(key){if(!assets.some(a=>a.storage_key===key))throw Error('wrong key');return {data:{metadata:{eTag:'fixture-'+key}}}},async download(key){const a=assets.find(x=>x.storage_key===key);if(!a)throw Error('wrong key');f.downloads++;const c=document.createElement('canvas');c.width=a.width_px;c.height=a.height_px;c.getContext('2d').fillRect(0,0,c.width,c.height);return {data:await new Promise(resolve=>c.toBlob(resolve,'image/png'))}}}}},async rpc(name,args){
  if(name==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
  if(name==='v0_admin_read'){if(args.p_kind==='session')return {data:{account_id:admin,role:'admin'}};if(args.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:peer,display_name:'Media Delta fixture',conversation_id:room,contact_group:'other',preview_text:'Ảnh',latest_at:at(55),unread_count:0}]}};if(args.p_kind==='thread'){f.legacy++;throw Error('legacy thread forbidden in delta proof')}}
  if(name==='v0_admin_thread_delta'){if(args.p_conversation_id!==room)throw Error('wrong room');const limit=args.p_limit,visible=messages.slice(-f.count).slice(-limit),set=new Set(visible.map(m=>m.id));f.limits.push(limit);return {data:{account_id:admin,room,limit,available:f.count,messages:section(visible,args.p_known_messages),assets:section(assets.filter(a=>set.has(a.message_id)).map(a=>a.id===assets[0].id&&f.metaMode==='missing'?{...a,width_px:null,height_px:null}:a),args.p_known_assets)}}}
  if(name==='v0_admin_media_revisions')return {data:{account_id:admin,room,revisions:args.p_keys.filter(k=>assets.some(a=>a.storage_key===k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};
  if(name==='v0_admin_media')return {data:{account_id:admin,assets}};
  if(name==='v0_admin_mark_seen')return {data:{account_id:admin,conversation_id:room,last_read_at:at(55),unread_count:0}};
  throw Error('unexpected RPC '+name);
 }})};
}
module.exports=async function mediaC1DeltaProof(browser,engine,runtime=false){
 const source=fs.readFileSync('index.html','utf8'),boundary='function appShellActive(){';
 assert.equal(source.split(boundary).length,2);
 const html=source.replace(boundary,'window.__fixtureC1Scroll=ScrollController;window.__fixtureC1Native=()=>mountScrollS4();\n'+boundary);
 for(const party of ['A','B']){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  console.log('MEDIA-PARENT-01 C1 E5 default regression '+engine+' '+party+' '+(runtime?'normal URL':'diagnostic baseline opt-out'));
  const settle=()=>page.evaluate(async()=>{for(let i=0;i<8;i++)await new Promise(requestAnimationFrame)});
  const report=()=>page.evaluate(()=>{const t=document.querySelector('#messages'),S=window.__fixtureC1Scroll;return {ids:[...t.children].filter(n=>n.dataset.liveMessageId).map(n=>n.dataset.liveMessageId),anchor:S.captureReadingAnchor(t),position:S.savedPosition(),top:t.scrollTop,limits:fixtureDeltaMedia.limits.slice(),legacy:fixtureDeltaMedia.legacy,owners:[...t.children].filter(n=>n.dataset.liveMessageId).every(n=>n.parentElement===t&&n.dataset.messageActions==='true')}});
  const waitIds=expected=>page.waitForFunction(expected=>[...document.querySelectorAll('#messages > [data-live-message-id]')].map(n=>n.dataset.liveMessageId).join('|')===expected.join('|'),expected,{timeout:30000});
  try{
   const sdk='('+fixture.toString()+')('+[admin,peer,room,ids,party].map(JSON.stringify).join(',')+');';
   await page.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
   await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
   await page.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
   await page.goto(origin+'?live=1&delta=1&cachecheck=1'+(runtime?'':'&apicheck=1&mediac1=0'));
   if(runtime){const q=new URL(page.url()).searchParams;assert(!q.has('apicheck')&&!q.has('mediac1'),'default candidate must not use diagnostics to enable C1');}
   await page.locator('#contacts').getByText('Media Delta fixture',{exact:true}).click();
   await waitIds(ids.slice(-30));
   // Rows can arrive before Main.finishNavigation commits the route and initial tail.
   const pair=ids.slice(30,32),tile=page.locator('#messages > [data-live-message-id="'+pair[0]+'"] .media-tile');
   const diagnostic=()=>page.evaluate(({id,admin})=>{
    const t=document.querySelector('#messages'),row=t?.querySelector('[data-live-message-id="'+id+'"]'),g=row?.querySelector('[data-live-image-group]'),tile=g?.querySelector('.media-tile'),img=tile?.querySelector('img'),rect=n=>{if(!n)return null;const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
    let view=null;try{view=JSON.parse(sessionStorage.getItem('0v.view.v1:'+admin)||'null')}catch{}
    return {screen:document.querySelector('#app')?.dataset.screen,room:t?.dataset.liveRoom,view,top:t?.scrollTop,max:t?t.scrollHeight-t.clientHeight:null,thread:rect(t),row:rect(row),group:rect(g),tile:rect(tile),state:tile?.dataset.imageState,phase:tile?.dataset.imagePhase,srcScheme:img?.src?.split(':')[0],complete:img?.complete,naturalWidth:img?.naturalWidth,readyCount:t?.querySelectorAll('[data-image-state=ready]').length,loadingCount:t?.querySelectorAll('[data-image-state=loading]').length,errorCount:t?.querySelectorAll('[data-image-state=error]').length,stats:window.crmCacheStats?.(),fixture:window.fixtureDeltaMedia};
   },{id:pair[0],admin});
   try{
    await page.waitForFunction(({admin,peer,room})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+admin)||'null');return v?.screen==='chat'&&v.contact===peer&&document.querySelector('#messages')?.dataset.liveRoom===room},{admin,peer,room},{timeout:15000});
    await settle();
    console.log('MEDIA-PARENT-01 C1 E3d before target '+engine+' '+party,JSON.stringify(await diagnostic()));
    // Establish explicit history-reading intent before scrolling to a distant image.
    await page.locator('#messages').evaluate(t=>t.dispatchEvent(new WheelEvent('wheel',{deltaY:-500,bubbles:true})));
    await tile.scrollIntoViewIfNeeded();await settle();
    console.log('MEDIA-PARENT-01 C1 E3d target visible '+engine+' '+party,JSON.stringify(await diagnostic()));
    await page.waitForFunction(id=>{const n=document.querySelector('[data-live-message-id="'+id+'"] [data-image-state=ready] img');return n?.complete&&n.naturalWidth>0},pair[0],{timeout:30000});
   }catch(error){console.error('MEDIA-PARENT-01 C1 E3d target failure '+engine+' '+party,JSON.stringify(await diagnostic()));throw error}
   console.log('MEDIA-PARENT-01 C1 E3d target ready '+engine+' '+party,JSON.stringify(await diagnostic()));
   // Apply the E3a equal-width candidate to the original direct message nodes and leave active across paging/viewer.
   const geometry=await page.evaluate(({pair,party,runtime})=>{
    const t=document.querySelector('#messages'),nodes=pair.map(id=>t.querySelector(':scope > [data-live-message-id="'+id+'"]')),groups=nodes.map(n=>n.querySelector('[data-live-image-group="1"]')),saved=new Map();
    const set=(n,k,v)=>{if(!saved.has(n))saved.set(n,n.getAttribute('style'));n.style.setProperty(k,v,'important')};
    const rect=n=>n.getBoundingClientRect(),w=runtime?142:157,gap=runtime?4:6;
    if(!runtime){nodes.forEach((n,i)=>{set(n,'box-sizing','border-box');set(n,'width',w+'px');set(n,'max-width',w+'px');set(n,'min-width','0px');set(n,'align-self',party==='A'?'flex-start':'flex-end');set(n,'margin-left',party==='A'&&i===1?(w+gap)+'px':'0px');set(n,'margin-right',party==='B'&&i===0?(w+gap)+'px':'0px');set(groups[i],'width',w+'px');set(groups[i],'max-width',w+'px')});
    const height=Math.max(...nodes.map(n=>rect(n).height));nodes.forEach(n=>set(n,'min-height',height+'px'));set(nodes[1],'margin-top',((parseFloat(getComputedStyle(nodes[1]).marginTop)||0)+rect(nodes[0]).top-rect(nodes[1]).top)+'px');}
    const measure=()=>({same:nodes.every((n,i)=>n.isConnected&&n.parentElement===t&&n.dataset.liveMessageId===pair[i]&&n.dataset.messageActions==='true'),pairError:Math.max(Math.abs(rect(nodes[0]).top-rect(nodes[1]).top),Math.abs(rect(nodes[0]).bottom-rect(nodes[1]).bottom),Math.abs(rect(groups[1]).left-rect(groups[0]).right-gap)),widths:groups.map(g=>rect(g).width),active:nodes.every(n=>Math.abs(parseFloat(n.style.width)-w)<=1)});
    window.__fixtureC1Pair={measure,restore:()=>{for(const [n,s] of saved)s===null?n.removeAttribute('style'):n.setAttribute('style',s)}};
    return measure();
   },{pair,party,runtime});
   console.log('MEDIA-PARENT-01 C1 projection source '+engine+' '+party,JSON.stringify({runtime,geometry}));
   assert(geometry.same&&geometry.active&&geometry.pairError<=1,JSON.stringify(geometry));
   await tile.scrollIntoViewIfNeeded();await page.locator('#messages').evaluate(t=>{t.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true}));t.scrollTop=Math.max(0,t.scrollTop-1)});await settle();
   const before=await report();assert(before.anchor?.id&&!before.position.pinned,JSON.stringify(before));
   const stages=[];
   for(const count of [50,56]){
    const more=page.locator('#messages > [data-delta-more]');await more.waitFor({state:'attached'});await page.waitForFunction(()=>!document.querySelector('#messages > [data-delta-more]').disabled);
    // First page is requested during manual motion; second is requested at rest.
    if(count===56)await page.waitForFunction(()=>!window.__fixtureC1Scroll.interacting());
    const interaction=await more.evaluate((n,count)=>{const s=window.__fixtureC1Scroll;if(count===50)document.querySelector('#messages').dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true}));const moving=s.interacting();n.click();return moving},count);
    assert.equal(interaction,count===50,'history request motion precondition');
    await waitIds(ids.slice(-count));await settle();
    const after=await report(),layout=await page.evaluate(()=>window.__fixtureC1Pair.measure());
    const drift=after.anchor?.id===before.anchor.id?Math.abs(after.anchor.offset-before.anchor.offset):null;
    console.log('MEDIA-PARENT-01 C1 E3d delta '+engine+' '+party+' '+count,JSON.stringify({before:before.anchor,after:after.anchor,drift,layout,limits:after.limits,legacy:after.legacy,owners:after.owners,interaction}));
    assert.equal(after.legacy,0);assert(after.owners&&layout.same&&layout.active&&layout.pairError<=1&&drift!==null&&drift<=1,JSON.stringify({before,after,layout,drift}));stages.push(after);
   }
   assert(stages[0].limits.includes(50)&&stages[1].limits.includes(70));assert.equal(await page.locator('#messages > [data-delta-more]').count(),0);
   await tile.scrollIntoViewIfNeeded();await settle();const vBefore=await report();
   await tile.click();await page.locator('[data-media-viewer-stage]').waitFor({state:'visible'});await page.getByRole('dialog',{name:'Xem ảnh'}).getByRole('button',{name:'Đóng',exact:true}).click();await page.locator('[data-media-viewer-stage]').waitFor({state:'detached'});await settle();
   const vAfter=await report(),layout=await page.evaluate(()=>window.__fixtureC1Pair.measure()),drift=Math.abs(vAfter.top-vBefore.top);
   console.log('MEDIA-PARENT-01 C1 E3d active viewer '+engine+' '+party,JSON.stringify({drift,layout,idsSame:vAfter.ids.join('|')===vBefore.ids.join('|')}));
   assert.deepEqual(vAfter.ids,vBefore.ids);assert(layout.same&&layout.active&&layout.pairError<=1&&drift<=1);
   // E4c: actual owner projection on every inventory size, driven by intercepted Realtime + delta RPC.
   // Paging has already raised the real window limit to 70; use no fixture styles or direct DOM writes.
   if(runtime){
    const counts=Array.from({length:56},(_,i)=>i+1);
    for(const count of counts){
     const prior=await page.evaluate(n=>{const f=window.fixtureDeltaMedia;if(typeof f.wake!=='function')throw Error('missing Realtime fixture callback');const calls=f.limits.length;f.count=n;f.wake({eventType:'UPDATE'});return calls},count);
     await page.waitForFunction(calls=>window.fixtureDeltaMedia.limits.length>calls,prior);
     await waitIds(ids.slice(-count));await settle();
     const sample=await page.evaluate(()=>{
      const t=document.querySelector('#messages'),rows=[...t.children].filter(n=>n.dataset.liveMessageId),rect=n=>n.getBoundingClientRect(),cs=getComputedStyle(t),left=rect(t).left+t.clientLeft+parseFloat(cs.paddingLeft),right=left+t.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),lanes=[];
      let containment=0,ratioError=0,pairError=0,laneGapError=0,ownership=true;
      for(const n of rows){const g=n.querySelector('[data-live-image-group="1"]'),tile=g?.querySelector('.media-tile');if(!g||!tile)throw Error('missing image slot');const r=rect(n),m=rect(g),p=rect(tile),ratio=parseFloat(tile.style.getPropertyValue('--ratio'));ownership=ownership&&n.parentElement===t&&n.dataset.messageActions==='true';containment=Math.max(containment,left-m.left,m.right-right);ratioError=Math.max(ratioError,Math.abs(p.width-p.height*ratio));const prev=lanes.at(-1);if(prev&&Math.abs(prev.top-r.top)<=1){const last=prev.members.at(-1);pairError=Math.max(pairError,Math.abs(m.left-last.right-4),Math.abs(r.bottom-prev.bottom));prev.members.push(m)}else{if(prev)laneGapError=Math.max(laneGapError,Math.abs(r.top-prev.bottom-6));lanes.push({top:r.top,bottom:r.bottom,members:[m]})}}
      return {ids:rows.map(n=>n.dataset.liveMessageId),pairs:lanes.filter(l=>l.members.length===2).length,maxLane:Math.max(0,...lanes.map(l=>l.members.length)),containment,ratioError,pairError,laneGapError,ownership,physicalLatestGap:Math.abs(lanes.at(-1).bottom-rect(rows.at(-1)).bottom),legacy:window.fixtureDeltaMedia.legacy}
     });
     console.log('MEDIA-PARENT-01 C1 E4c realtime inventory '+engine+' '+party+' '+count,JSON.stringify({...sample,ids:undefined}));
     assert.deepEqual(sample.ids,ids.slice(-count));assert(sample.ownership&&sample.legacy===0&&sample.pairs===Math.floor(count/2)&&sample.maxLane<=2&&sample.containment<=1&&sample.ratioError<=1&&sample.pairError<=1&&sample.laneGapError<=1&&sample.physicalLatestGap<=1,JSON.stringify({count,sample}));
    }
    console.log('MEDIA-PARENT-01 C1 E4c 1–56 realtime inventory PASS '+engine+' '+party);
    // E4d: same 56 original rows, no synthetic RPC or explicit projector call during resize.
    // The user has to be able to rotate/resize without waiting for another Realtime message.
    const resizeResults=[];
    await page.waitForFunction(()=>!window.__fixtureC1Scroll.interacting());
    await page.evaluate(()=>window.__fixtureC1Scroll.jumpToLatest());
    await page.waitForFunction(()=>{const s=window.__fixtureC1Scroll;return s.following()&&!s.interacting()&&s.edge().max-s.edge().top<=1});
    await settle();
    for(const width of [320,375,390,430,390]){
     const beforeResize=await page.evaluate(()=>({calls:window.fixtureDeltaMedia.limits.length,nodes:[...document.querySelectorAll('#messages > [data-live-message-id]')].map(n=>n.dataset.liveMessageId)}));
     await page.setViewportSize({width,height:844});await settle();
     const result=await page.evaluate(()=>{
      const t=document.querySelector('#messages'),rs=[...t.children].filter(n=>n.dataset.liveMessageId),cs=getComputedStyle(t),rect=n=>n.getBoundingClientRect(),left=rect(t).left+t.clientLeft+parseFloat(cs.paddingLeft),right=left+t.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),lanes=[];
      let containment=0,pairError=0,ratioError=0;
      for(const row of rs){const g=row.querySelector('[data-live-image-group="1"]'),tile=g?.querySelector('.media-tile');if(!tile)throw Error('missing image');const r=rect(row),m=rect(g),p=rect(tile),ratio=parseFloat(tile.style.getPropertyValue('--ratio'));containment=Math.max(containment,left-m.left,m.right-right);ratioError=Math.max(ratioError,Math.abs(p.width-p.height*ratio));const last=lanes.at(-1);if(last&&Math.abs(last.top-r.top)<=1){pairError=Math.max(pairError,Math.abs(m.left-last.right-4),Math.abs(r.bottom-last.bottom));last.right=m.right;last.count++}else lanes.push({top:r.top,bottom:r.bottom,right:m.right,count:1})}
      return {viewport:innerWidth,ids:rs.map(n=>n.dataset.liveMessageId),ownership:rs.every(n=>n.parentElement===t&&n.dataset.messageActions==='true'),pairs:lanes.filter(l=>l.count===2).length,maxLane:Math.max(...lanes.map(l=>l.count)),containment,pairError,ratioError,calls:window.fixtureDeltaMedia.limits.length,tailDistance:Math.max(0,t.scrollHeight-t.clientHeight-t.scrollTop),lastRowBottom:rect(rs.at(-1)).bottom,viewportBottom:rect(t).bottom};
     });
     console.log('MEDIA-PARENT-01 C1 E4d resize '+engine+' '+party+' '+width,JSON.stringify({...result,ids:undefined,beforeCalls:beforeResize.calls}));
     assert.deepEqual(result.ids,beforeResize.nodes);assert(result.ownership&&result.maxLane<=2&&result.containment<=1&&result.pairError<=1&&result.ratioError<=1&&result.tailDistance<=1,JSON.stringify({width,result}));
     resizeResults.push(result);
    }
    console.log('MEDIA-PARENT-01 C1 E4d resize PASS '+engine+' '+party,JSON.stringify(resizeResults.map(x=>({width:x.viewport,pairs:x.pairs,tailDistance:x.tailDistance}))));
    // E4e: odd prepend via Realtime delta; measure the same pre-existing reading ID, not whichever row becomes first.
    async function inventory(count,metaMode){
     const calls=await page.evaluate(({count,metaMode})=>{const f=window.fixtureDeltaMedia,calls=f.limits.length;f.count=count;f.metaMode=metaMode;f.wake({eventType:'UPDATE'});return calls},{count,metaMode});
     await page.waitForFunction(calls=>window.fixtureDeltaMedia.limits.length>calls,calls);await waitIds(ids.slice(-count));await settle();
    }
    await inventory(55,'original');
    await page.locator('#messages').evaluate(t=>t.dispatchEvent(new WheelEvent('wheel',{deltaY:-500,bubbles:true})));
    await page.locator('[data-live-message-id="'+ids[25]+'"]').scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>!window.__fixtureC1Scroll.interacting());await settle();
    const oddBefore=await report();assert(oddBefore.anchor?.id&&!oddBefore.position.pinned);
    await inventory(56,'original');
    const oddAfter=await report(),sameOffset=await page.evaluate(id=>{const t=document.querySelector('#messages'),n=t.querySelector('[data-live-message-id="'+id+'"]');return n?n.getBoundingClientRect().top-t.getBoundingClientRect().top:null},oddBefore.anchor.id),oddDrift=sameOffset===null?null:Math.abs(sameOffset-oddBefore.anchor.offset);
    console.log('MEDIA-PARENT-01 C1 E4e odd prepend '+engine+' '+party,JSON.stringify({id:oddBefore.anchor.id,drift:oddDrift,owners:oddAfter.owners,count:oddAfter.ids.length}));
    assert.deepEqual(oddAfter.ids,ids);assert(oddAfter.owners&&oddDrift!==null&&oddDrift<=1);
    // E4f: same original asset ID/key, distinct delta revision supplies late dimensions.
    // The fixture storage bytes stay unchanged; only the server metadata becomes known.
    await inventory(55,'original');await inventory(56,'missing');
    const lateTile=page.locator('[data-live-message-id="'+ids[0]+'"] .media-tile');
    await lateTile.scrollIntoViewIfNeeded();
    await page.waitForFunction(id=>{const n=document.querySelector('[data-live-message-id="'+id+'"] [data-image-state=ready] img');return n?.complete&&n.naturalWidth>0},ids[0],{timeout:30000});
    await page.waitForFunction(()=>!window.__fixtureC1Scroll.interacting());await settle();
    const lateBefore=await page.evaluate(id=>{const t=document.querySelector('[data-live-message-id="'+id+'"] .media-tile');window.__lateC1Tile=t;return {ratio:parseFloat(t.style.getPropertyValue('--ratio')),url:t.querySelector('img')?.src,downloads:window.fixtureDeltaMedia.downloads}},ids[0]);
    assert(Math.abs(lateBefore.ratio-1)<.01,JSON.stringify(lateBefore));
    await page.locator('#messages').evaluate(t=>t.dispatchEvent(new WheelEvent('wheel',{deltaY:-500,bubbles:true})));await page.locator('[data-live-message-id="'+ids[25]+'"]').scrollIntoViewIfNeeded();await page.waitForFunction(()=>!window.__fixtureC1Scroll.interacting());await settle();
    const lateAnchor=(await report()).anchor;assert(lateAnchor?.id);
    await inventory(56,'known');
    const lateAfter=await page.evaluate(({id,url})=>{const t=document.querySelector('[data-live-message-id="'+id+'"] .media-tile');return {ratio:parseFloat(t.style.getPropertyValue('--ratio')),sameTile:t===window.__lateC1Tile,urlSame:!!url&&t.querySelector('img')?.src===url,downloads:window.fixtureDeltaMedia.downloads}},{id:ids[0],url:lateBefore.url});
    const lateOffset=await page.evaluate(id=>{const t=document.querySelector('#messages'),n=t.querySelector('[data-live-message-id="'+id+'"]');return n?n.getBoundingClientRect().top-t.getBoundingClientRect().top:null},lateAnchor.id),lateDrift=lateOffset===null?null:Math.abs(lateOffset-lateAnchor.offset);
    console.log('MEDIA-PARENT-01 C1 E4f late metadata '+engine+' '+party,JSON.stringify({beforeRatio:lateBefore.ratio,beforeDownloads:lateBefore.downloads,...lateAfter,drift:lateDrift}));
    assert(Math.abs(lateAfter.ratio-lateBefore.ratio)<.01&&lateAfter.sameTile&&lateAfter.urlSame&&lateAfter.downloads===lateBefore.downloads&&lateDrift!==null&&lateDrift<=1,JSON.stringify({lateAfter,lateDrift}));
    // Exercise the native checkpoint tool on the real owner, with no content export and no automatic native acceptance.
    const native=await page.evaluate(()=>{const api=window.__fixtureC1Native();const before=api.c1Begin(),report=api.c1Finish(),f5=api.c1AfterReload();api.dispose();return {before,report,f5}});
    assert(native.before&&native.report?.status==='MEASURED_NOT_ACCEPTED'&&native.report.after.c1Enabled&&native.report.checks.ids&&native.report.checks.ownership&&native.report.comparableReady>0&&native.report.sameURL===native.report.comparableReady&&native.report.sameTile===native.report.comparableReady&&!native.report.changed&&native.report.downloadDelta===0&&native.f5?.status==='F5_CHECKPOINT_ONLY',JSON.stringify(native));
    assert(!JSON.stringify(native).includes('blob:')&&!JSON.stringify(native).includes(ids[0]));
    console.log('MEDIA-PARENT-01 C1 native checkpoint tool '+engine+' '+party,JSON.stringify(native));


   }
  }finally{try{await page.evaluate(()=>window.__fixtureC1Pair?.restore())}finally{await page.close()}}
 }
};
