// ACTION-ONCE E2c: exact HTML, external in-memory authority, actual browser picker/F5.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');

const html=require('./composer-e2.cjs')();
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu',caption='Caption kiểm thử phục hồi ảnh',firstContact='00000000-0000-4000-8000-000000000003',firstRoom='30000000-0000-4000-8000-000000000002',firstMessage='50000000-0000-4000-8000-000000000003',firstName='Khách chưa có hội thoại',firstBody='Tin đầu tiên cho khách mới';
const sdk='('+function(c){
 const {admin,room}=c;const callbacks=[];
 window.fixtureWake=()=>{callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));return callbacks.length};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin},access_token:c.token}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__fixtureRPC(n,a),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return window.__fixtureInfo(key)},async download(key){try{const bytes=await window.__fixtureDownload(key);return {data:new Blob([new Uint8Array(bytes)],{type:key==='fixture/report.csv'?'text/csv':'image/png'})}}catch{return {error:{message:'fixture download failed'}}}}}}}})};
 const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  const owner=u.pathname.match(/^\/functions\/v1\/v21-media-owner-e6\/(prepare|finish)$/),upload=u.pathname.match(/^\/storage\/v1\/object\/v21-media\/(.+)$/);
  if(!owner&&!upload)return original(input,init);
  if(init?.headers?.Authorization!=='Bearer '+c.token||init.method!=='POST')throw Error('fixture auth');
  const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body)):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert']});
  return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
 };
}.toString()+')('+JSON.stringify({admin,room,token:'e30.'+Buffer.from(JSON.stringify({aal:'aal2',session_id:'70000000-0000-4000-8000-000000000001'})).toString('base64url')+'.fixture'})+');';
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
 const context=await browser.newContext({viewport:{width:390,height:844},offline:false}),p=await context.newPage();
 // Fake signed-in session and existing owner endpoints; block every actual external request.
 let online=false,textCalls=0,textRow=null,firstCalls=0,firstRow=null,firstReadFails=0,holdFirstRead=true;const originalRPC=server.rpc;
 await p.exposeFunction('__fixtureRPC',async(n,a)=>{
  if(n==='v0_admin_send_text'&&a.p_contact_id===firstContact){firstCalls++;assert.equal(a.p_body,firstBody);if(!firstRow)firstRow={id:firstMessage,conversation_id:firstRoom,sender_account_id:admin,client_id:a.p_client_id,body:a.p_body,created_at:new Date().toISOString()};assert.equal(firstRow.client_id,a.p_client_id);return {data:{account_id:admin,message_id:firstMessage,conversation_id:firstRoom}}}
  if(n==='v0_admin_read'&&a.p_kind==='thread'&&a.p_conversation_id===firstRoom){if(holdFirstRead){firstReadFails++;return {data:{account_id:admin,messages:[]}}}const {client_id,...row}=firstRow;return {data:{account_id:admin,messages:[row]}}}
  if(n==='v0_admin_media'&&a.p_conversation_id===firstRoom)return {data:{account_id:admin,assets:[]}};
  if(n==='v0_admin_send_text'){textCalls++;assert.equal(a.p_contact_id,contact);assert.equal(a.p_body,'Tin thử outbox');if(!textRow)textRow={id:'50000000-0000-4000-8000-000000000002',conversation_id:room,sender_account_id:admin,client_id:a.p_client_id,body:a.p_body,created_at:new Date().toISOString()};assert.equal(textRow.client_id,a.p_client_id);return {data:{account_id:admin,message_id:textRow.id,conversation_id:room}}}
  const result=await originalRPC(n,a);if(n==='v0_admin_read'&&a.p_kind==='directory')result.data.contacts.push({id:firstContact,display_name:firstName,conversation_id:firstRow?firstRoom:null,contact_group:'other',preview_text:firstRow?firstBody:'',latest_at:firstRow?.created_at||null});if(n==='v0_admin_read'&&a.p_kind==='thread'){if(textRow)result.data.messages.push(textRow);result.data.messages=result.data.messages.map(({client_id,...row})=>row)}if(n==='v0_admin_media')result.data.assets=result.data.assets.map(({id,message_id,kind,mime_type,storage_key,width_px,height_px,sort_index})=>({id,message_id,kind,mime_type,storage_key,width_px,height_px,sort_index}));return result
 });
 await p.exposeFunction('__fixtureMedia',server.media);await p.exposeFunction('__fixtureInfo',key=>server.state.stored.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}});await p.exposeFunction('__fixtureDownload',server.download);
 await p.addInitScript(()=>{window.fixtureOnline=false;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.fixtureOnline})});
 await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
 await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
 await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 const ready=()=>p.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),room);
 await p.goto(origin+'?live=1&cachecheck=1');await p.locator('#contacts').getByText(name,{exact:true}).click();await ready();
 const draft=p.locator('#draft'),send=p.getByRole('button',{name:'Gửi tin nhắn',exact:true});
 const imgs=await p.evaluate(()=>{const c=document.createElement('canvas');const x=c.getContext('2d');return ['#224466','#bb5533'].map((color,i)=>{c.width=i?24:3024;c.height=i?16:4032;x.fillStyle=color;x.fillRect(0,0,c.width,c.height);return c.toDataURL(i?'image/png':'image/jpeg',.92).split(',')[1]})});
 const files=imgs.map((bytes,i)=>({name:'fixture-'+i+(i?'.png':'.jpg'),mimeType:i?'image/png':'image/jpeg',buffer:Buffer.from(bytes,'base64')}));
 const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#mediaBtn').click()]);await picker.setFiles(files);await p.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===2&&document.querySelector('#composer').dataset.mediaPending==='false');
 await draft.fill(caption);await send.click();
 await p.waitForFunction(()=>document.querySelector('#draft').value===''&&document.querySelectorAll('[data-outbox-preview] img').length===2);assert.equal(server.state.calls.length,0);
 const key=await p.locator('[data-outbox-state]').getAttribute('data-live-message-id');assert(key?.startsWith('pending:0v:'));
 await p.reload();await ready();await p.waitForFunction(()=>document.querySelectorAll('[data-outbox-preview] img').length===2);assert.equal(await p.locator('[data-outbox-state]').getAttribute('data-live-message-id'),key);
 await draft.fill('Bản nháp mới không được xóa');await p.evaluate(()=>{fixtureOnline=true;window.dispatchEvent(new Event('online'))});
 await p.waitForFunction(id=>document.querySelectorAll('[data-live-message-id="'+id+'"]').length===1&&!document.querySelector('[data-outbox-state]'),message,{timeout:20000});
 assert.equal(await draft.inputValue(),'Bản nháp mới không được xóa');assert.equal(server.state.commits,1);assert.equal(server.state.ticket.client_id,key.slice(8));assert(server.state.ticket.images[0].width*server.state.ticket.images[0].height<=4000000&&server.state.ticket.images[0].width<3024);assert.equal(server.state.ticket.images[1].width,24);assert.deepEqual(server.state.calls,['prepare','upload','upload','finish','prepare','finish']);await p.waitForFunction(()=>window.crmCacheStats?.().durableWrites>=2,null,{timeout:30000});const beforeF5=server.state.downloads;await p.reload();await ready();await p.waitForFunction(id=>document.querySelectorAll('[data-live-message-id="'+id+'"] [data-image-state=ready] img').length===2,message);assert.equal(server.state.downloads,beforeF5);
 await p.evaluate(()=>{fixtureOnline=false});await draft.fill('Tin thử outbox');await send.click();await p.waitForFunction(()=>document.querySelector('#draft').value===''&&!!document.querySelector('[data-outbox-state]'));assert.equal(textCalls,0);
 await p.evaluate(()=>{fixtureOnline=true;window.dispatchEvent(new Event('online'))});await p.waitForFunction(()=>document.querySelector('[data-live-message-id="50000000-0000-4000-8000-000000000002"]')&&!document.querySelector('[data-outbox-state]'),null,{timeout:20000});assert.equal(textCalls,1);
 console.log('ACTION-OUTBOX E2c actual composer '+engine.name()+' PASS: real picker, offline projection, F5 same pending ID, original owner lost ACK recovery, new draft preserved, text immediate; intercepted authority only');

 // Use a new page with an independent view but the same browser storage to exercise
 // no-room navigation, offline durable admission and reload before server creates room.
 const q=await context.newPage();
 await q.exposeFunction('__fixtureRPC',async(n,a)=>{
  if(n==='v0_admin_send_text'){assert.equal(a.p_contact_id,firstContact);assert.equal(a.p_body,firstBody);firstCalls++;if(!firstRow)firstRow={id:firstMessage,conversation_id:firstRoom,sender_account_id:admin,client_id:a.p_client_id,body:a.p_body,created_at:new Date().toISOString()};assert.equal(a.p_client_id,firstRow.client_id);return {data:{account_id:admin,message_id:firstMessage,conversation_id:firstRoom}}}
  if(n==='v0_admin_read'&&a.p_kind==='thread'&&a.p_conversation_id===firstRoom){if(holdFirstRead){firstReadFails++;return {data:{account_id:admin,messages:[]}}}const {client_id,...row}=firstRow;return {data:{account_id:admin,messages:[row]}}}
  if(n==='v0_admin_media'&&a.p_conversation_id===firstRoom)return {data:{account_id:admin,assets:[]}};
  const r=await originalRPC(n,a);if(n==='v0_admin_read'&&a.p_kind==='directory')r.data.contacts.push({id:firstContact,display_name:firstName,conversation_id:firstRow?firstRoom:null,contact_group:'other',preview_text:firstRow?firstBody:'',latest_at:firstRow?.created_at||null});return r
 });
 await q.exposeFunction('__fixtureMedia',()=>{throw Error('unexpected media writer')});await q.exposeFunction('__fixtureInfo',key=>({data:{metadata:{eTag:'fixture-'+key}}}));await q.exposeFunction('__fixtureDownload',server.download);
 await q.addInitScript(()=>{window.fixtureOnline=false;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.fixtureOnline})});
 await q.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
 await q.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
 await q.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await p.close();
 await q.goto(origin+'?live=1');await q.locator('#contacts').getByText(firstName,{exact:true}).click();
 await q.waitForFunction(()=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===''&&!document.querySelector('#composer')?.inert);
 await q.locator('#draft').fill(firstBody);await q.getByRole('button',{name:'Gửi tin nhắn',exact:true}).click();
 await q.waitForFunction(()=>document.querySelector('#draft').value===''&&!!document.querySelector('[data-outbox-state]'));const firstKey=await q.locator('[data-outbox-state]').getAttribute('data-live-message-id');assert.equal(firstCalls,0);
 await q.reload();await q.waitForFunction(()=>!!document.querySelector('[data-outbox-state]'));assert.equal(await q.locator('[data-outbox-state]').getAttribute('data-live-message-id'),firstKey);
 // A restored outbox bubble can paint before Main.finishNavigation unlocks the composer.
 // Use the same interactive readiness gate as the initial no-room open; prove input
 // was accepted before permitting the owner ACK, without relaxing the final assertion.
 await q.waitForFunction(()=>{const app=document.querySelector('#app'),form=document.querySelector('#composer');return app?.dataset.screen==='chat'&&!app.hidden&&document.querySelector('#messages')?.dataset.liveRoom===''&&form&&!form.inert&&!form.hidden});
 await q.locator('#draft').fill('Bản nháp mới sau tin đầu tiên');
 assert.equal(await q.locator('#draft').inputValue(),'Bản nháp mới sau tin đầu tiên','new draft not accepted before first-contact ACK');
 assert.equal(firstCalls,0,'owner called while offline');
 await q.evaluate(()=>{fixtureOnline=true;window.dispatchEvent(new Event('online'))});
 // waitForFunction's page-side polling expects a synchronous predicate; a Promise
 // can be truthy before the async IDB read completes. Poll the resolved boolean.
 const receiptReady=async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('0v-action-outbox-e1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const rows=await new Promise((resolve,reject)=>{const r=db.transaction('commands').objectStore('commands').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});db.close();return rows.some(r=>r.room===null&&r.receipt?.room&&r.attempts>=1)};
 const receiptDeadline=Date.now()+20000;let receiptObserved=false;
 while(Date.now()<receiptDeadline){if(await q.evaluate(receiptReady)){receiptObserved=true;break}await new Promise(r=>setTimeout(r,50))}
 assert.equal(receiptObserved,true,'durable first-contact receipt not observed');
 assert.equal(firstCalls,1);assert(firstReadFails>=1);assert.equal(firstRow.client_id,firstKey.slice(8));holdFirstRead=false;
 await q.waitForFunction(({id,room})=>document.querySelector('#messages')?.dataset.liveRoom===room&&document.querySelectorAll('[data-live-message-id="'+id+'"]').length===1&&!document.querySelector('[data-outbox-state]'),{id:firstMessage,room:firstRoom},{timeout:20000});
 assert.equal(firstCalls,1);assert.equal(await q.locator('#draft').inputValue(),'Bản nháp mới sau tin đầu tiên');
 console.log('ACTION-OUTBOX E3g actual first-contact composer '+engine.name()+' PASS: offline, F5 same ID, server room, failed readback retries without writer, newer draft preserved');
 await q.close();
 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
