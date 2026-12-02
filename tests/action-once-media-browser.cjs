// ACTION-ONCE E2c: exact HTML, external in-memory authority, actual browser picker/F5.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const {sharedIntentFixture}=require('./shared-intent-fixture.cjs');
const html=fs.readFileSync('index.html','utf8');
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu',caption='Caption kiểm thử phục hồi ảnh';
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
function authority({withFile=false}={}){
 const state={ticket:null,stored:new Map(),ack:null,commits:0,calls:[],downloads:0,threadReads:0,fileAttempts:0,fileHold:null,loseFinish:true};
 const reply=(status,payload)=>({status,payload});
 const rpc=async(n,a)=>{
  if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
  if(n==='v0_admin_read'){
   if(a.p_kind==='session')return {data:{account_id:admin,role:'admin'}};
   if(a.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:contact,display_name:name,conversation_id:room,contact_group:'other',preview_text:state.ack?caption:'Tin mẫu',latest_at:state.ack?.message.created_at||'2026-11-27T00:00:00Z'}]}};
   if(a.p_kind==='thread'&&a.p_conversation_id===room){state.threadReads++;return {data:{account_id:admin,messages:[{id:seed,conversation_id:room,sender_account_id:contact,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},...(state.ack?[state.ack.message]:[])]}};}
  }
  if(n==='v0_admin_media'&&a.p_conversation_id===room)return {data:{account_id:admin,assets:[...(state.ack?.media||[]),...(withFile?[{id:'60000000-0000-4000-8000-000000000001',message_id:seed,conversation_id:room,owner_account_id:contact,kind:'file',mime_type:'text/csv',file_name:'report.csv',storage_key:'fixture/report.csv',sort_index:0,deleted_at:null}]:[])]}};
  if(n==='v0_admin_media_revisions'&&a.p_conversation_id===room)return {data:{account_id:admin,room,revisions:a.p_keys.filter(k=>state.stored.has(k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};
  if(n==='v0_admin_send_text')throw Error('unexpected text writer');
  return {error:{code:'PGRST202',message:'fixture unsupported'}};
 };
 const media=async(action,p)=>{
  state.calls.push(action);
  if(action==='prepare'){
   assert.equal(p.room,room);assert.equal(p.body,caption);assert.equal(p.images.length,2);
   if(state.ticket)assert.deepEqual(p,state.ticket);else state.ticket=structuredClone(p);
   return reply(200,{ok:true,state:state.ack?'committed':'pending',paths:p.images.map(x=>admin+'/'+room+'/'+x.id)});
  }
  if(action==='upload'){
   assert.equal(p.upsert,'false');const item=state.ticket.images.find(x=>p.path===admin+'/'+room+'/'+x.id);assert(item);
   const bytes=Buffer.from(p.bytes);assert.equal(bytes.length,item.size);assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
   if(state.stored.has(p.path))return reply(409,{error:'Duplicate'});state.stored.set(p.path,bytes);return reply(200,{});
  }
  assert.equal(action,'finish');assert.equal(p.room,room);assert.equal(p.client_id,state.ticket.client_id);
  for(const x of state.ticket.images)assert(state.stored.has(admin+'/'+room+'/'+x.id));
  if(!state.ack){state.commits++;state.ack={message:{id:message,conversation_id:room,sender_account_id:admin,client_id:p.client_id,body:caption,created_at:new Date().toISOString(),deleted_at:null},media:state.ticket.images.map((x,i)=>({id:x.id,message_id:message,conversation_id:room,owner_account_id:admin,storage_key:admin+'/'+room+'/'+x.id,kind:'image',content_hash:x.sha256,size_bytes:x.size,mime_type:x.mime,width_px:x.width,height_px:x.height,sort_index:i,deleted_at:null}))}}
  if(state.loseFinish){state.loseFinish=false;return reply(503,{ok:false})}
  return reply(200,{ok:true,ack:state.ack});
 };
 const download=async key=>{if(withFile&&key==='fixture/report.csv'){const n=++state.fileAttempts;if(state.fileHold)await state.fileHold;if(n===1)throw Error('fixture retry');return [...Buffer.from('name,qty')]}assert(state.stored.has(key));state.downloads++;return [...state.stored.get(key)]};
 return {state,rpc,media,download};
}
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});const server=authority();
 try{
  const install=async (p,active=server,metrics=null)=>{
   await p.exposeFunction('__fixtureRPC',async(n,a)=>{if(metrics){if(n==='v0_admin_read'&&a.p_kind==='thread')metrics.thread++;if(n==='v0_admin_read'&&a.p_kind==='directory')metrics.directory++;if(n==='v0_admin_media_revisions')metrics.revisions++}return active.rpc(n,a)});
   await p.exposeFunction('__fixtureMedia',active.media);
   await p.exposeFunction('__fixtureInfo',key=>{if(metrics)metrics.info++;return active.state.stored.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}}});
   await p.exposeFunction('__fixtureDownload',async key=>{const bytes=await active.download(key);if(metrics&&key!=='fixture/report.csv'){metrics.downloads++;metrics.bytes+=bytes.length}return bytes});
   if(metrics)await p.exposeFunction('__fixtureMetrics',()=>({...metrics}));
   await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
   await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
   await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  };
  const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();await install(p);
  const ready=async page=>{await page.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),room)};
  const open=async page=>{await page.locator('#contacts').getByText(name,{exact:true}).click();await ready(page)};
  const canonical=async page=>{await page.waitForFunction(id=>{const n=document.querySelectorAll('[data-live-message-id="'+id+'"]');return n.length===1&&n[0].querySelectorAll('[data-image-state=ready] img').length===2&&[...n[0].querySelectorAll('[data-image-state=ready] img')].every(x=>x.complete&&x.naturalWidth>0)},message);assert.equal(await page.locator('[data-live-pending=true]').count(),0)};
  await p.goto(origin+'?live=1');await open(p);
  const imgs=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=16;c.height=24;const x=c.getContext('2d');return ['#224466','#bb5533'].map(color=>{x.fillStyle=color;x.fillRect(0,0,16,24);return c.toDataURL('image/png').split(',')[1]})});
  const files=imgs.map((bytes,i)=>({name:'fixture-'+i+'.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')}));
  const choose=async()=>{const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#mediaBtn').click()]);await picker.setFiles(files);await p.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===2&&document.querySelector('#composer').dataset.mediaPending==='false')};
  const send=p.getByRole('button',{name:'Gửi tin nhắn',exact:true}),draft=p.locator('#draft');
  await draft.fill(caption);await choose();await send.click();await p.getByText(/Chưa xác nhận gửi ảnh/).waitFor();assert.equal(server.state.commits,1);assert.deepEqual(server.state.calls,['prepare','upload','upload','finish']);const ticket=structuredClone(server.state.ticket);
  await p.reload();await ready(p);await p.getByText(/Ảnh trước chưa xác nhận/).waitFor();await p.getByRole('button',{name:'Kiểm tra lệnh trước',exact:true}).waitFor();assert.equal(server.state.calls.length,4,'reload must not upload or send');
  await choose();await draft.fill('Caption sai');await send.click();await p.getByText(/Ảnh trước chưa xác nhận/).waitFor();await p.getByRole('button',{name:'Kiểm tra lệnh trước',exact:true}).waitFor();assert.equal(server.state.calls.length,4);
  await draft.fill(caption);await send.click();await p.waitForFunction(()=>document.querySelector('#draft').value===''&&document.querySelectorAll('[data-draft-media] .draft-media-item').length===0);
  assert.deepEqual(server.state.ticket,ticket);assert.deepEqual(server.state.calls,['prepare','upload','upload','finish','prepare','finish']);assert.equal(server.state.commits,1);
  await canonical(p);await p.evaluate(()=>{fixtureWake();fixtureWake();fixtureWake()});await canonical(p);
  await p.reload();await ready(p);await canonical(p);assert.equal(server.state.calls.length,6);
  // A second *independent* storage partition can read the one canonical server result.
  // This is read/reconciliation proof, not a claim that independently generated send IDs are the same intent.
  const independent=await browser.newContext({viewport:{width:390,height:844}});try{
   const b=await independent.newPage();await install(b);await b.goto(origin+'?live=1');await open(b);await canonical(b);assert.equal(await b.evaluate(()=>localStorage.getItem('0v.action.text.v1')),null);assert.equal(server.state.calls.length,6);
  }finally{await independent.close()}
  console.log('ACTION-ONCE-01 E2c media '+engine.name()+' PASS: real picker 2 images, committed lost finish, F5 zero send, wrong caption blocked, exact client/asset IDs, 2 uploads total, 1 canonical row after ACK/Realtime/F5, independent read, 0 production calls');

  // E3b: independent browser contexts use a test-only server intent port, which
  // delegates the exact existing prepare/upload/finish fixture. No localStorage
  // injection or change to production composer/SDK. Real UI renders canonical rows.
  const sharedServer=authority({withFile:true}),target={contact,room},sessions=new Map([['A',admin],['B',admin],['X','foreign']]);
  const manifest=files.map(f=>({sha256:createHash('sha256').update(f.buffer).digest('hex'),size:f.buffer.length,mime:f.mimeType,width:16,height:24}));
  let entered,release;const started=new Promise(r=>entered=r),hold=new Promise(r=>release=r);
  const intent=sharedIntentFixture({authorize:(s,t)=>t.contact===contact&&t.room===room?sessions.get(s):null,owner:async cmd=>{
   assert.equal(cmd.kind,'media');assert.equal(cmd.actor,admin);assert.deepEqual(cmd.target,target);
   const request={room,client_id:cmd.client_id,body:cmd.body,images:cmd.images};
   const prep=await sharedServer.media('prepare',request);assert.equal(prep.status,200);
   if(prep.payload.state!=='committed')for(let i=0;i<cmd.images.length;i++){
    const up=await sharedServer.media('upload',{path:prep.payload.paths[i],bytes:[...files[i].buffer],upsert:'false'});assert.equal(up.status,200);
   }
   const finish=await sharedServer.media('finish',{room,client_id:cmd.client_id});
   if(finish.status===503){entered();await hold;throw Error('lost finish ACK')}
   assert.equal(finish.status,200);const ack=finish.payload.ack;
   assert.equal(ack.message.deleted_at,null);
   for(let i=0;i<cmd.images.length;i++){const a=ack.media[i],x=cmd.images[i];assert.deepEqual([a.id,a.storage_key,a.owner_account_id,a.size_bytes,a.mime_type,a.width_px,a.height_px,a.sort_index,a.deleted_at],[x.id,admin+'/'+room+'/'+x.id,admin,x.size,x.mime,x.width,x.height,i,null])}
   const read=await sharedServer.rpc('v0_admin_read',{p_kind:'thread',p_conversation_id:room}),media=await sharedServer.rpc('v0_admin_media',{p_conversation_id:room});
   assert.deepEqual(read.data.messages.find(m=>m.id===ack.message.id),ack.message);
   assert.deepEqual(media.data.assets.filter(m=>m.message_id===ack.message.id),ack.media);
   return ack;
  }});
  const ca=await browser.newContext({viewport:{width:390,height:844}}),cb=await browser.newContext({viewport:{width:390,height:844}});
  try{
   const a=await ca.newPage(),b=await cb.newPage();
   const metrics=()=>({thread:0,directory:0,revisions:0,info:0,downloads:0,bytes:0}),ma=metrics(),mb=metrics();
   for(const [page,s,m] of [[a,'A',ma],[b,'B',mb]]){
    await install(page,sharedServer,m);
    await page.exposeFunction('__sharedSubmit',(id,body,images)=>intent.submit(s,id,body,images));
   }
   await a.exposeFunction('__sharedIssue',()=>intent.issue('A',target,'media',caption,manifest));
   await a.exposeFunction('__sharedHandoff',(id,recipient)=>intent.handoff('A',id,recipient));
   await a.goto(origin+'?live=1&cachecheck=1');await open(a);await b.goto(origin+'?live=1&cachecheck=1');await open(b);
   await a.evaluate(()=>localStorage.setItem('fixture-partition','A'));assert.equal(await b.evaluate(()=>localStorage.getItem('fixture-partition')),null);
   const id=await a.evaluate(()=>window.__sharedIssue());
   const submit=(page,body=caption,images=manifest)=>page.evaluate(({id,body,images})=>window.__sharedSubmit(id,body,images),{id,body,images});
   await assert.rejects(submit(b),/denied/);await assert.rejects(a.evaluate(id=>window.__sharedHandoff(id,'X'),id),/denied/);
   await a.evaluate(id=>window.__sharedHandoff(id,'B'),id);
   await assert.rejects(submit(b,'wrong caption'),/mismatch/);await assert.rejects(submit(b,caption,[...manifest].reverse()),/mismatch/);
   const lost=assert.rejects(submit(a),/lost finish ACK/);
   await Promise.race([started,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('owner did not enter')),10000);t.unref()})]);
   assert.equal(sharedServer.state.commits,1);assert.deepEqual(await submit(b),{status:'busy'});release();await lost;
   const ackB=await submit(b),ackA=await submit(a);assert.deepEqual(ackA,ackB);
   assert.equal(ackB.ack.message.client_id,id);assert.equal(sharedServer.state.commits,1);assert.deepEqual(sharedServer.state.calls,['prepare','upload','upload','finish','prepare','finish']);
   for(const page of [a,b]){await page.evaluate(()=>fixtureWake());await canonical(page)}
   // E3c: distinguish repeated Realtime from reload; wait for the
   // authoritative thread read rather than sampling an already-ready DOM.
   const delta=(m,previous)=>Object.fromEntries(Object.keys(m).map(k=>[k,m[k]-previous[k]]));
   const stats=page=>page.evaluate(()=>typeof window.crmCacheStats==='function'?window.crmCacheStats():{diagnosticUnavailable:true,url:location.href});
   for(const page of [a,b])assert.equal(await page.evaluate(()=>typeof window.crmCacheStats),'function','enable existing cachecheck diagnostic');
   const persisted=async page=>{await page.waitForFunction(()=>{const s=window.crmCacheStats?.();return !!s&&s.durableWrites+s.durableWriteErrors>=2},{},{timeout:30000}).catch(async e=>{console.error('E3d cache persistence blocker',engine.name(),await stats(page));throw e});const s=await stats(page);assert(s.durableWrites>=2&&s.durableWriteErrors===0,JSON.stringify(s));return {writes:s.durableWrites,errors:s.durableWriteErrors,hits:s.durableHits}};
   const persistedA=await persisted(a),persistedB=await persisted(b);
   // Wait on Node-side counters, not a Promise-valued page predicate.
   // The real runtime debounces events and then refreshes directory after thread.
   const poll=async(fn,label)=>{const until=Date.now()+15000;while(!fn()){if(Date.now()>until)throw Error(label+' '+JSON.stringify({ma,mb}));await new Promise(r=>setTimeout(r,25))}};
   const phase=async(page,m)=>{
    await page.bringToFront();assert.equal(await page.evaluate(()=>document.hidden),false);
    const prior={...m};const callbacks=await page.evaluate(()=>{fixtureWake();return fixtureWake()});
    assert(callbacks>0,'Realtime callback registered');
    await poll(()=>m.thread>prior.thread&&m.directory>prior.directory,'Realtime read not observed');
    await canonical(page);
    // Wait through two paints so image materialization is included.
    await page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)});
    return delta(m,prior);
   };
   const realtimeA=await phase(a,ma),realtimeB=await phase(b,mb),beforeF5={...mb};
   assert(realtimeA.thread>0&&realtimeB.thread>0,JSON.stringify({realtimeA,realtimeB}));
   assert.equal(realtimeA.downloads+realtimeB.downloads,0);
   await b.reload();await ready(b);await canonical(b);assert.equal(sharedServer.state.calls.length,6);
   const f5B=delta(mb,beforeF5);
   const warmDelta=realtimeA.downloads+realtimeB.downloads+f5B.downloads;
   const afterF5=await stats(b);
   console.log('ACTION-ONCE-01 E3d CACHE '+engine.name()+' '+JSON.stringify({persistedA,persistedB,realtimeA,realtimeB,f5B,durableHits:afterF5.durableHits,durableWrites:afterF5.durableWrites,durableWriteErrors:afterF5.durableWriteErrors}));
   assert.equal(f5B.downloads,0,JSON.stringify(f5B));assert.equal(f5B.bytes,0);assert(afterF5.durableHits>=2,JSON.stringify(afterF5));
   // Keep measured diagnostic separate from the existing full cache CI gate.
   // Do not infer a cache failure cause from an incomplete SDK fixture.
   // Hold actual file download across 20 synthetic repeat events, then retry once.
   let releaseFile;sharedServer.state.fileHold=new Promise(r=>releaseFile=r);
   const file=a.getByRole('button',{name:'report.csv',exact:true});await file.click();
   await a.waitForFunction(()=>[...document.querySelectorAll('button')].some(x=>x.textContent==='report.csv'&&x.getAttribute('aria-busy')==='true'));
   await file.evaluate(el=>{for(let i=0;i<20;i++)el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))});
   releaseFile();sharedServer.state.fileHold=null;
   const retry=a.getByRole('button',{name:'Không tải được · Thử lại',exact:true});await retry.waitFor();assert.equal(sharedServer.state.fileAttempts,1);
   await retry.click();await a.locator('a[download="report.csv"]').waitFor();assert.equal(sharedServer.state.fileAttempts,2);
   sessions.delete('B');await assert.rejects(submit(b),/denied/);assert.equal(sharedServer.state.commits,1);
   console.log('ACTION-ONCE-01 E3b '+engine.name()+' PASS: separate browser contexts, explicit handoff, busy/lost ACK/retry, one canonical media row, two uploads, Realtime/F5, load 20 repeats and retry, measured additional image downloads='+warmDelta+', 0 production calls');
  }finally{release();await ca.close();await cb.close()}

 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
