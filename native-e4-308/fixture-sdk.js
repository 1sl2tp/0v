/* Native E4 browser adapter from CI 5c7cd2f30356a988340c6e0e78e032bb410292ec; synthetic only. */
'use strict';
(()=>{
const origin='https://fixture.invalid/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu',caption='Caption kiểm thử phục hồi ảnh';

const assert=(x,msg)=>{if(!x)throw Error(msg||'fixture assertion')};assert.equal=(a,b)=>assert(a===b,'fixture equality');assert.deepEqual=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),'fixture immutable payload');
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
   const bytes=new Uint8Array(p.bytes);assert.equal(bytes.length,item.size);assert.equal(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join(''),item.sha256);
   if(state.stored.has(p.path))return reply(409,{error:'Duplicate'});state.stored.set(p.path,bytes);return reply(200,{});
  }
  assert.equal(action,'finish');assert.equal(p.room,room);assert.equal(p.client_id,state.ticket.client_id);
  for(const x of state.ticket.images)assert(state.stored.has(admin+'/'+room+'/'+x.id));
  if(!state.ack){state.commits++;state.ack={message:{id:message,conversation_id:room,sender_account_id:admin,client_id:p.client_id,body:caption,created_at:new Date().toISOString(),deleted_at:null},media:state.ticket.images.map((x,i)=>({id:x.id,message_id:message,conversation_id:room,owner_account_id:admin,storage_key:admin+'/'+room+'/'+x.id,kind:'image',content_hash:x.sha256,size_bytes:x.size,mime_type:x.mime,width_px:x.width,height_px:x.height,sort_index:i,deleted_at:null}))}}
  if(state.loseFinish){state.loseFinish=false;return reply(503,{ok:false})}
  return reply(200,{ok:true,ack:state.ack});
 };
 const download=async key=>{if(withFile&&key==='fixture/report.csv'){const n=++state.fileAttempts;if(state.fileHold)await state.fileHold;if(n===1)throw Error('fixture retry');return [...new TextEncoder().encode('name,qty')]}assert(state.stored.has(key));state.downloads++;return [...state.stored.get(key)]};
 return {state,rpc,media,download};
}

const server=authority({withFile:true}),state=server.state,key='native-e4-308:'+location.pathname,metrics={thread:0,directory:0,downloads:0,bytes:0,info:0};
const saved=JSON.parse(localStorage.getItem(key)||'null');if(saved){Object.assign(state,saved);state.stored=new Map(saved.stored.map(([k,v])=>[k,new Uint8Array(v)]));state.fileHold=null;}
function persist(){const {fileHold,...s}=state;localStorage.setItem(key,JSON.stringify({...s,stored:[...state.stored].map(([k,v])=>[k,[...v]])}));}
window.__fixtureRPC=async(n,a)=>{if(n==='v0_admin_read'&&a.p_kind==='thread')metrics.thread++;if(n==='v0_admin_read'&&a.p_kind==='directory')metrics.directory++;return server.rpc(n,a)};
window.__fixtureMedia=async(action,p)=>{if(action==='prepare'&&p.images.some(x=>x.size>100000))return {status:413,payload:{error:'Use two small lab PNGs only'}};const r=await server.media(action,p);persist();return r;};
window.__fixtureInfo=async k=>{metrics.info++;return state.stored.has(k)?{data:{metadata:{eTag:'fixture-'+k}}}:{error:{statusCode:'404'}}};
window.__fixtureDownload=async k=>{try{const a=await server.download(k);if(k!=='fixture/report.csv'){metrics.downloads++;metrics.bytes+=a.length}return a}finally{persist()}};
window.nativeE4Report=()=>({candidate:'5c7cd2f30356a988340c6e0e78e032bb410292ec',origin:location.origin,mode:navigator.standalone||matchMedia('(display-mode:standalone)').matches?'PWA':'Safari/Web',userAgent:navigator.userAgent,secure:isSecureContext,locks:!!navigator.locks,share:typeof navigator.share==='function',clipboard:!!navigator.clipboard,commits:state.commits,operations:[...state.calls],fileAttempts:state.fileAttempts,canonicalId:state.ack?.message.id??null,visibleRows:document.querySelectorAll('#messages [data-live-message-id="'+message+'"]').length,metrics:{...metrics},cache:window.crmCacheStats?.(),syntheticAuth:true,productionNetworkBlocked:true});
window.nativeE4Sample=async i=>{const c=document.createElement('canvas');c.width=16;c.height=24;const x=c.getContext('2d');x.fillStyle=['#224466','#bb5533'][i];x.fillRect(0,0,16,24);const b=await new Promise(r=>c.toBlob(r,'image/png'));const url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download='fixture-'+i+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);};
(function(c){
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
})({admin,room});
})();