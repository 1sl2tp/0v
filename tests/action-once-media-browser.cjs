// ACTION-ONCE E2c: exact HTML, external in-memory authority, actual browser picker/F5.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const html=fs.readFileSync('index.html','utf8');
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu',caption='Caption kiểm thử phục hồi ảnh';
const sdk='('+function(c){
 const {admin,room}=c;const callbacks=[];
 window.fixtureWake=()=>callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin},access_token:'fixture-only'}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__fixtureRPC(n,a),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return {data:{metadata:{eTag:'fixture-'+key}}}},async download(key){const bytes=await window.__fixtureDownload(key);return {data:new Blob([new Uint8Array(bytes)],{type:'image/png'})}}}}}})};
 const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  const owner=u.pathname.match(/^\/functions\/v1\/v21-media-owner-e6\/(prepare|finish)$/),upload=u.pathname.match(/^\/storage\/v1\/object\/v21-media\/(.+)$/);
  if(!owner&&!upload)return original(input,init);
  if(init?.headers?.Authorization!=='Bearer fixture-only'||init.method!=='POST')throw Error('fixture auth');
  const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body)):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert']});
  return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
 };
}.toString()+')('+JSON.stringify({admin,room})+');';
function authority(){
 const state={ticket:null,stored:new Map(),ack:null,commits:0,calls:[],downloads:0,loseFinish:true};
 const reply=(status,payload)=>({status,payload});
 const rpc=async(n,a)=>{
  if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
  if(n==='v0_admin_read'){
   if(a.p_kind==='session')return {data:{account_id:admin,role:'admin'}};
   if(a.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:contact,display_name:name,conversation_id:room,contact_group:'other',preview_text:state.ack?caption:'Tin mẫu',latest_at:state.ack?.message.created_at||'2026-11-27T00:00:00Z'}]}};
   if(a.p_kind==='thread'&&a.p_conversation_id===room)return {data:{account_id:admin,messages:[{id:seed,conversation_id:room,sender_account_id:contact,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},...(state.ack?[state.ack.message]:[])]}};
  }
  if(n==='v0_admin_media'&&a.p_conversation_id===room)return {data:{account_id:admin,assets:state.ack?.media||[]}};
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
 const download=async key=>{assert(state.stored.has(key));state.downloads++;return [...state.stored.get(key)]};
 return {state,rpc,media,download};
}
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});const server=authority();
 try{
  const install=async p=>{
   await p.exposeFunction('__fixtureRPC',server.rpc);await p.exposeFunction('__fixtureMedia',server.media);await p.exposeFunction('__fixtureDownload',server.download);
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
  await p.reload();await ready(p);await p.getByText(/Lệnh gửi ảnh trước chưa xác nhận/).waitFor();assert.equal(server.state.calls.length,4,'reload must not upload or send');
  await choose();await draft.fill('Caption sai');await send.click();await p.getByText(/Lệnh gửi trước chưa xác nhận/).waitFor();assert.equal(server.state.calls.length,4);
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
 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
