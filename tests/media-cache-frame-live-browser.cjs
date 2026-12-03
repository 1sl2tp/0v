// Isolated exact release HTML. No real accounts, requests, or writes.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu';
const sdk='('+function(c){
 const {admin,room}=c;const callbacks=[];
 window.fixtureWake=()=>{callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));return callbacks.length};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin},access_token:'fixture-only'}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__fixtureRPC(n,a),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return window.__fixtureInfo(key)},async download(key){try{const bytes=await window.__fixtureDownload(key);return {data:new Blob([new Uint8Array(bytes)],{type:key==='fixture/report.csv'?'text/csv':'image/png'})}}catch{return {error:{message:'fixture download failed'}}}}}}}})};
 const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  const owner=u.pathname.match(/^\/functions\/v1\/v21-media-owner-e6\/(prepare|finish)$/),upload=u.pathname.match(/^\/storage\/v1\/object\/v21-media\/(.+)$/);
  if(!owner&&!upload)return original(input,init);
  if(init?.headers?.Authorization!=='Bearer fixture-only'||init.method!=='POST')throw Error('fixture auth');
  const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body)):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert']});
  return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
 };
}.toString()+')('+JSON.stringify({admin,room})+');';

const id=i=>'60000000-0000-4000-8000-'+String(i).padStart(12,'0');
const dims=[[80,160],[180,90],[100,100],[90,160]];
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();
  const bytes=new Map(),assets=dims.map(([w,h],i)=>({id:id(i+1),message_id:message,conversation_id:room,owner_account_id:contact,kind:'image',mime_type:'image/png',storage_key:'fixture/photo-'+i+'.png',width_px:i===3?null:w,height_px:i===3?null:h,sort_index:i,deleted_at:null}));
  const state={downloads:0,bytes:0,batch:0,info:0,hold:false,release:null,attempts:new Map(),failOnce:assets[0].storage_key,failed:0};
  const msgs=[{id:seed,conversation_id:room,sender_account_id:contact,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},{id:message,conversation_id:room,sender_account_id:contact,body:'',created_at:'2026-11-27T00:01:00Z'}];
  const rpc=async(n,a)=>{
   if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
   if(n==='v0_admin_read'){
    if(a.p_kind==='session')return {data:{account_id:admin,role:'admin'}};
    if(a.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:contact,display_name:name,conversation_id:room,contact_group:'other',preview_text:'Ảnh',latest_at:msgs.at(-1).created_at}]}};
    if(a.p_kind==='thread')return {data:{account_id:admin,messages:msgs}};
   }
   if(n==='v0_admin_media')return {data:{account_id:admin,assets}};
   if(n==='v0_admin_media_revisions'){state.batch++;return {data:{account_id:admin,room,revisions:a.p_keys.filter(k=>bytes.has(k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};}
   return {error:{code:'PGRST202',message:'fixture unsupported'}};
  };
  await p.exposeFunction('__fixtureRPC',rpc);
  await p.exposeFunction('__fixtureMedia',()=>{throw Error('unexpected write')});
  await p.exposeFunction('__fixtureInfo',key=>{state.info++;return bytes.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}}});
  await p.exposeFunction('__fixtureDownload',async key=>{assert(bytes.has(key));const b=bytes.get(key);state.attempts.set(key,(state.attempts.get(key)||0)+1);if(state.hold)await state.release;if(state.failOnce===key){state.failOnce=null;state.failed++;throw Error('controlled cold download failure')}state.downloads++;state.bytes+=b.length;return [...b]});
  await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
  await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
  await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  await p.goto(origin+'?medialab=1');
  const imgs=await p.evaluate(ds=>ds.map(([w,h])=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle='#335577';g.fillRect(0,0,w,h);return c.toDataURL('image/png').split(',')[1]}),dims);
  imgs.forEach((b,i)=>bytes.set(assets[i].storage_key,Buffer.from(b,'base64')));
  // Actual intercepted live room, delayed downloads, exact DOM and F5.
  await p.setViewportSize({width:390,height:844});let release;state.hold=true;state.release=new Promise(r=>release=r);
  await p.goto(origin+'?live=1&cachecheck=1');await p.locator('#contacts').getByText(name,{exact:true}).click();
  const group=p.locator('[data-live-message-id="'+message+'"] [data-media-stable-frame=true]');
  await group.waitFor();const tiles=group.locator('.media-tile');
  const measure=()=>tiles.evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
  const before=await measure();assert.equal(before.length,4);
  // Hold actual cold I/O until the visible runtime exposes a pending phase; do not infer it from a placeholder alone.
  let pending;try{await group.locator('[data-image-state=loading][data-image-phase=network], [data-image-state=loading][data-image-phase=shared]').first().waitFor({state:'visible',timeout:15000});pending=await tiles.evaluateAll(es=>es.map(e=>({state:e.dataset.imageState,phase:e.dataset.imagePhase,status:e.querySelector('[data-fixed-image-status]')?.textContent,ready:!!e.querySelector('img')?.naturalWidth})));assert(pending.some(x=>x.state==='loading'&&['network','shared'].includes(x.phase)&&!x.ready&&x.status));assert.equal(state.downloads,0);assert(state.attempts.size>=1&&state.attempts.size<=2,'bounded active cold requests');}finally{state.hold=false;release()}
  await group.locator('[data-image-state=error]').waitFor({state:'visible'});await group.locator('[data-image-state=ready]').nth(2).waitFor({state:'attached'});
  const failed=await group.locator('[data-image-state=error]').evaluate(e=>({phase:e.dataset.imagePhase,busy:e.getAttribute('aria-busy'),status:e.querySelector('[data-fixed-image-status]')?.textContent}));assert.deepEqual(failed,{phase:'error',busy:'false',status:'Thử lại'});assert.equal(state.failed,1);
  const failedGeometry=await measure();assert(Math.max(...before.flatMap((r,i)=>r.slice(2).map((v,j)=>Math.abs(v-failedGeometry[i][j+2]))))<=1);
  await group.locator('[data-image-state=error]').click();
  await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});
  const pixels=await tiles.evaluateAll(es=>es.map(e=>({ready:e.dataset.imageState==='ready',width:e.querySelector('img')?.naturalWidth||0,height:e.querySelector('img')?.naturalHeight||0,statusHidden:e.querySelector('[data-fixed-image-status]')?.hidden})));assert(pixels.every(x=>x.ready&&x.width>0&&x.height>0&&x.statusHidden));assert.deepEqual(assets.map(a=>state.attempts.get(a.storage_key)),[2,1,1,1]);
  const after=await measure();assert(Math.max(...before.flatMap((r,i)=>r.slice(2).map((v,j)=>Math.abs(v-after[i][j+2]))))<=1);
  await p.waitForFunction(()=>window.crmCacheStats().durableWrites>=4,{},{timeout:30000});
  const warm={...state};const warmAttempts=Array.from(state.attempts.values()).reduce((a,b)=>a+b,0);await p.reload();await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});
  const f5=await p.evaluate(()=>window.crmCacheStats());assert.equal(f5.downloads,0);assert.equal(f5.downloadBytes,0);assert(f5.durableHits>=4);assert(state.batch>warm.batch,'default metadata batch exercised');assert.equal(Array.from(state.attempts.values()).reduce((a,b)=>a+b,0),warmAttempts,'warm F5 cannot even attempt a storage download');
  const pre=await measure();assets[3].width_px=90;assets[3].height_px=160;await p.evaluate(()=>window.fixtureWake());await p.waitForTimeout(800);const post=await measure();assert(Math.max(...pre.flatMap((r,i)=>r.map((v,j)=>Math.abs(v-post[i][j]))))<=1);
  assert.equal(state.downloads,warm.downloads,'Realtime metadata-only refresh must not redownload');
  console.log('MEDIA-CACHE-FRAME live '+engine.name()+' '+JSON.stringify({f5Downloads:f5.downloads,f5Bytes:f5.downloadBytes,durableHits:f5.durableHits,batch:state.batch-warm.batch,metadataGeometryStable:true,controlledColdPending:pending,failed,recoveredPixels:pixels,attempts:assets.map(a=>state.attempts.get(a.storage_key))}));
 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
