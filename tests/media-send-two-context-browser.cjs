// Integrated synthetic SDK test of actual room entry, image cache and read-through. No production traffic.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const origin='https://1sl2tp.github.io/0v/';
const sourceHTML=fs.readFileSync('index.html','utf8'),fixtureBoundary='function appShellActive(){';
assert.equal(sourceHTML.split(fixtureBoundary).length,2);
// Only the intercepted synthetic HTML exposes internal owners. No production global.
const html=sourceHTML.replace(fixtureBoundary,'window.__fixtureOwners=()=>({Message,ContentAPI,MediaController,ScrollController,Geometry,FamilyRegistry,auditGeometry,readOwnerRuntime:()=>Object.keys(OwnerRuntime)});\n'+fixtureBoundary);
const admin='00000000-0000-4000-8000-000000000001',peer='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001';
const ids=[1,2,3,4].map(i=>'40000000-0000-4000-8000-00000000000'+i);
const sdk='('+function(admin,peer,room,ids){
 const at=i=>new Date(Date.UTC(2026,10,27,2,i)).toISOString();
 const messages=ids.map((id,i)=>({id,conversation_id:room,sender_account_id:i===3?admin:peer,created_at:at(i+1),body:i===0?'Nội dung cũ '.repeat(180):i===3?'Đã nhận hàng':''}));
 const assets=[1,2].map(i=>({id:'50000000-0000-4000-8000-00000000000'+i,message_id:ids[i],kind:'image',mime_type:i===1?'image/png':'image/jpeg',storage_key:'fixture/image'+i+(i===1?'.png':'.jpg'),width_px:i===1?1200:1800,height_px:i===1?1800:1200,sort_index:0}));
 const f=window.fixture={seen:[],downloads:0,bytes:0,metadata:0,batches:0,confirmed:true,callbacks:[],revoked:false};
 window.fixtureApply=({message,media,revoked=false},wake=true)=>{f.revoked=revoked;if(message&&!messages.some(m=>m.id===message.id)){messages.push(message);assets.push(...media)}if(wake)for(const cb of f.callbacks)cb({eventType:'INSERT',new:message||{}})};
 // Fixture authority is test-only and survives reload independently of the SDK resource cache.
 // The app never reads this key; no snapshot, image bytes or credentials are stored here.
 const authorityKey='__0v_ci_two_context_authority';
 const authority=JSON.parse(sessionStorage.getItem(authorityKey)||'null');
 if(authority)window.fixtureApply(authority,false);
 f.authority=()=>({messages:messages.length,assets:assets.length,batch:messages.some(m=>m.id==='40000000-0000-4000-8000-000000000005'),revoked:f.revoked});
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin}}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')f.callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){f.callbacks=[]},storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {async info(key){if(f.revoked)return {error:{statusCode:'403'}};if(!assets.some(a=>a.storage_key===key))throw Error('wrong image');f.metadata++;if(f.parityMode==='deny')return {error:{statusCode:'403'}};if(f.parityMode==='missing')return {data:{}};if(f.parityMode==='hold')await new Promise(resolve=>window.fixtureReleaseParity=resolve);return {data:{metadata:{eTag:(f.parityMode==='mismatch'?'different-':'fixture-')+key}}}},async download(key){if(f.revoked)throw Error('permission denied');const asset=assets.find(a=>a.storage_key===key);if(!asset)throw Error('wrong image');f.downloads++;const canvas=document.createElement('canvas');canvas.width=asset.width_px;canvas.height=asset.height_px;const ctx=canvas.getContext('2d');for(let y=0;y<canvas.height;y+=16){ctx.fillStyle='rgb('+((y*13)%256)+','+((y*7)%256)+','+((y*3)%256)+')';ctx.fillRect(0,y,canvas.width,16)}const data=await new Promise(resolve=>canvas.toBlob(resolve,asset.mime_type,.85));if(!data||data.type!==asset.mime_type)throw Error('fixture encoding');canvas.width=0;canvas.height=0;f.bytes+=data.size;return {data}}}}},async rpc(name,args){
 if(name==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
 if(name==='v0_admin_read'){if(args.p_kind==='session')return {data:{account_id:admin,role:'admin'}};if(args.p_kind==='directory')return {data:{account_id:admin,contacts:f.revoked?[]:[{id:peer,display_name:'Hội thoại cache mẫu',conversation_id:room,contact_group:'other',preview_text:messages.at(-1).body,latest_at:messages.at(-1).created_at,read_ack_supported:true,last_read_at:f.confirmed?at(3):at(0),unread_count:f.confirmed?0:3,has_unread:!f.confirmed}]}};if(args.p_kind==='thread'&&args.p_conversation_id===room)return f.revoked?{error:{code:'42501',message:'permission denied'}}:{data:{account_id:admin,messages}}}
 if(name==='v0_admin_media'&&args.p_conversation_id===room)return f.revoked?{error:{code:'42501',message:'permission denied'}}:{data:{account_id:admin,assets}};
 if(name==='v0_admin_media_revisions'){if(args.p_conversation_id!==room)throw Error('wrong room');f.batches++;return {data:{account_id:admin,room,revisions:(f.revoked?[]:args.p_keys).filter(k=>assets.some(a=>a.storage_key===k)).map(path=>({path,etag:'fixture-'+path,version:''}))}}}
 if(name==='v0_admin_mark_seen'){if(args.p_conversation_id!==room)throw Error('wrong room');f.seen.push(args.p_message_ids);if(!ids.slice(0,3).every(id=>args.p_message_ids.includes(id)))return {data:{account_id:admin,conversation_id:room,last_read_at:at(0),unread_count:3}};f.confirmed=true;return {data:{account_id:admin,conversation_id:room,last_read_at:at(3),unread_count:0}}}
 throw Error('unexpected RPC '+name)
 }})};
}.toString()+')('+[admin,peer,room,ids].map(JSON.stringify).join(',')+');';


 // Two independent browser caches; server ACK/event is a synthetic authoritative read.
 const batchId='40000000-0000-4000-8000-000000000005';
 const batch={message:{id:batchId,conversation_id:room,sender_account_id:admin,created_at:'2026-11-27T02:05:00.000Z',body:'Ảnh mẫu batch ACK'},media:[0,1].map(i=>({id:'50000000-0000-4000-8000-00000000000'+(i+3),message_id:batchId,kind:'image',mime_type:'image/png',storage_key:'fixture/batch-'+i+'.png',width_px:48,height_px:96,sort_index:i})),revoked:false};
 const selector='[data-live-message-id="'+batchId+'"]';
 const ready=(p,n)=>p.waitForFunction(({selector,n})=>{const root=document.querySelector(selector);return root&&root.querySelectorAll('[data-image-state=ready] img').length===n&&[...root.querySelectorAll('[data-image-state=ready] img')].every(i=>i.complete&&i.naturalWidth>0)}, {selector,n},{timeout:30000});
 const stats=p=>p.evaluate(()=>({downloads:fixture.downloads,bytes:fixture.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
 // Read-only, bounded diagnostics; never print payload, credentials, paths, keys or image bytes.
 const diagnose=p=>p.evaluate(async({account,batchId})=>{
  const m=document.querySelector('#messages'),a=document.querySelector('#app'),f=window.fixture,stats=window.crmCacheStats?.();
  const inv=await Promise.race([new Promise(resolve=>{const req=indexedDB.open('0v-image-cache-v1',1);req.onupgradeneeded=()=>{req.transaction.abort();resolve({missing:true})};req.onerror=()=>resolve({error:req.error?.name});req.onsuccess=()=>{const db=req.result;try{const q=db.transaction('images').objectStore('images').getAll();q.onsuccess=()=>{const records=q.result;db.close();resolve({count:records.length,images:records.filter(x=>x.rev!=='package-v1').length,package:records.filter(x=>x.rev==='package-v1').map(x=>({size:x.size,expired:x.expires<=Date.now()}))})};q.onerror=()=>{db.close();resolve({error:q.error?.name})}}catch(e){db.close();resolve({error:e.name})}}}),new Promise(resolve=>setTimeout(()=>resolve({timeout:true}),1500))]);
  let view=null;try{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');view=v?{screen:v.screen,contactPresent:!!v.contact,pinned:v.bottom}:null}catch{}
  return {screen:a?.dataset.screen,hidden:document.hidden,focus:document.hasFocus(),composerInert:document.querySelector('#composer')?.inert,bootVisible:!!document.querySelector('#liveBoot')&&!document.querySelector('#liveBoot').hidden,bootError:!!document.querySelector('[data-boot-error]'),view,contactCount:document.querySelectorAll('#contacts .contact').length,rows:m?.querySelectorAll('[data-live-message-id]').length,batch:!!m?.querySelector('[data-live-message-id="'+batchId+'"]'),tiles:[...m?.querySelectorAll('[data-image-state]')||[]].map(x=>({state:x.dataset.imageState,phase:x.dataset.imagePhase,complete:x.querySelector('img')?.complete,width:x.querySelector('img')?.naturalWidth})),fixture:f?{downloads:f.downloads,bytes:f.bytes,batches:f.batches,callbacks:f.callbacks.length,revoked:f.revoked,authority:f.authority?.()}:null,cache:stats?{rpc:stats.rpc,durableHits:stats.durableHits,durableMisses:stats.durableMisses,durableWrites:stats.durableWrites,packageWrites:stats.packageWrites,packageRestores:stats.packageRestores,packageErrors:stats.packageErrors,localMisses:stats.localMisses,phases:stats.activeImagePhases}:null,inventory:inv};
 },{account:admin,batchId});
 (async()=>{for(const engine of [chromium,webkit]){const browser=await engine.launch();try{
  const devices=[];const authorityKey='__0v_ci_two_context_authority';
  for(let i=0;i<2;i++){
   const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
   const p=await context.newPage();devices.push(p);p.on('pageerror',e=>console.error('TWO-CONTEXT pageerror',engine.name(),i,e.name));
   await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
   await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk}));
   await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
   await p.goto(origin+'?live=1&cachecheck=1&metabatch=1&cacheparity=1&apicheck=1');
   await p.locator('#contacts').getByText('Hội thoại cache mẫu',{exact:true}).click();
   await p.waitForFunction(()=>fixture.callbacks.length===1&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert&&document.querySelectorAll('#messages [data-image-state=ready] img').length===2,{},{timeout:30000});
   assert.equal(await p.locator(selector).count(),0);
  }
  const proof=[];
  for(const p of devices){
   await p.bringToFront();
   const before=await stats(p);const at=Date.now();
   await p.evaluate(({key,b})=>{sessionStorage.setItem(key,JSON.stringify(b));fixtureApply(b)},{key:authorityKey,b:batch});await ready(p,2);
   const readyMs=Date.now()-at,after=await stats(p);assert.equal(await p.locator(selector).count(),1);assert.equal(after.downloads-before.downloads,2);
   await p.evaluate(b=>{fixtureApply(b);fixtureApply(b)},batch);
   await p.waitForTimeout(600);await ready(p,2);const repeated=await stats(p);
   assert.equal(await p.locator(selector).count(),1);assert.equal(repeated.downloads,after.downloads);assert.equal(repeated.bytes,after.bytes);
   await p.waitForFunction(()=>crmCacheStats().durableWrites>=4,{},{timeout:30000});
   await p.waitForFunction(({account,contact})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===contact},{account:admin,contact:peer},{timeout:15000});
   const device=devices.indexOf(p);console.log('TWO-CONTEXT before-F5',engine.name(),device,JSON.stringify(await diagnose(p)));const t=Date.now();await p.reload();await p.waitForFunction(()=>typeof fixture?.authority==='function');assert.deepEqual(await p.evaluate(()=>fixture.authority()),{messages:5,assets:4,batch:true,revoked:false},'F5 fixture authority must still contain committed batch');await ready(p,2).catch(async e=>{console.error('TWO-CONTEXT F5 diagnostic',engine.name(),device,JSON.stringify(await diagnose(p)));throw e});const f5=await stats(p);console.log('TWO-CONTEXT F5 passed',engine.name(),device,JSON.stringify(f5));
   assert.equal(f5.downloads,0);assert.equal(f5.bytes,0);assert(f5.durable>=2);assert.equal(await p.locator(selector).count(),1);
   proof.push({eventToReadyMs:readyMs,f5Ms:Date.now()-t,newDownloads:after.downloads-before.downloads,replayDownloads:repeated.downloads-after.downloads,f5Downloads:f5.downloads,f5Bytes:f5.bytes,durableHits:f5.durable});
  }
  console.log('MEDIA-SEND TWO-CONTEXT pre-revoke '+engine.name(),JSON.stringify(proof));
  const b=devices[1];await b.bringToFront();
  await b.evaluate(({key,x})=>{const next={...x,revoked:true};sessionStorage.setItem(key,JSON.stringify(next));fixtureApply(next)},{key:authorityKey,x:batch});
  await b.waitForFunction(peer=>!document.querySelector('#contacts [data-id="'+peer+'"]')&&!document.querySelector('#messages [data-live-message-id]'),peer,{timeout:30000}).catch(async e=>{console.error('REVOKE diagnostic',JSON.stringify(await b.evaluate(()=>({screen:document.querySelector('#app').dataset.screen,revoked:fixture.revoked,callbacks:fixture.callbacks.length,contacts:document.querySelectorAll('#contacts .contact').length,messages:document.querySelectorAll('#messages [data-live-message-id]').length,rpc:crmCacheStats().rpc}))));throw e});
  await b.reload();
  await b.waitForFunction(()=>typeof fixture?.authority==='function');assert.deepEqual(await b.evaluate(()=>fixture.authority()),{messages:5,assets:4,batch:true,revoked:true},'revoked fixture authority must survive F5');
  await b.waitForFunction(peer=>document.querySelector('#app')?.dataset.screen==='contacts'&&!document.querySelector('#contacts [data-id="'+peer+'"]'),peer,{timeout:30000});
  assert.equal(await b.locator(selector).count(),0);assert.equal(await b.locator('#messages img').count(),0);assert.equal((await stats(b)).downloads,0);
  assert.equal(await devices[0].locator(selector).count(),1);
  console.log('MEDIA-SEND TWO-CONTEXT '+engine.name(),JSON.stringify({proof,duplicateRows:0,revokedF5Hidden:true,authorizedOtherContext:true,transport:'synthetic wake / authoritative fixture read'}));
 }finally{await browser.close()}}})().catch(e=>{console.error(e);process.exitCode=1});
