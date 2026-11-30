// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const originalHTML=fs.readFileSync('index.html','utf8');
function replaceOnce(s,from,to){assert.equal(s.split(from).length,2,'staging insertion boundary');return s.replace(from,to)}
let html=replaceOnce(originalHTML,"&&!DraftMedia.list(selected).length&&!!draft.value.trim()","&&(!!draft.value.trim()||DraftMedia.list(selected).length>0)");
html=replaceOnce(html," async function sendText(){"," async function sendText(){\n  if(selected&&DraftMedia.list(selected).length)return sendStagingMedia();");
const composer=String.raw`
 const mediaPending=new Map();
 async function sendStagingMedia(){
  const contact=rows.find(r=>r.id===selected),owner=scope,items=contact?DraftMedia.list(contact.id):[],body=Input.commitMessage(draft.value).text;
  if(!owner||!contact||!items.length||sending||isTextComposing(draft)||DraftMedia.pending(contact.id))return;
  const id=contact.id,keys=items.map(x=>x.key).join(','),prior=mediaPending.get(id);
  if(prior&&(prior.body!==body||prior.keys!==keys)){setSendStatus('Khôi phục bản nháp trước để thử lại.');return}
  if(items.some(x=>x.kind!=='image'||!['image/jpeg','image/png'].includes(x.mime))){setSendStatus('Chỉ hỗ trợ PNG/JPEG.');return}
  sending=true;updateComposer();setSendStatus('Đang gửi ảnh…');
  try{
   let batch=prior;
   if(!batch){const images=[];for(const item of items){const bytes=await item.blob.arrayBuffer();const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');images.push({id:crypto.randomUUID(),sha256:digest,size:bytes.byteLength,mime:item.mime,width:item.width,height:item.height})}
    if(scope!==owner||selected!==id)throw Error('stale draft');
    batch={client_id:'0v:'+crypto.randomUUID(),body,keys,images,paths:null,uploaded:new Set()};mediaPending.set(id,batch)}
   if(!batch.paths)batch.paths=await window.__ciMedia.prepare({client_id:batch.client_id,body,images:batch.images});
   if(batch.paths.length!==items.length)throw Error('ticket count');
   for(let i=0;i<items.length;i++){if(scope!==owner||selected!==id)throw Error('stale draft');if(!batch.uploaded.has(i)){await window.__ciMedia.upload(batch.paths[i],items[i].blob);batch.uploaded.add(i)}}
   const ack=await window.__ciMedia.finish({client_id:batch.client_id});
   if(scope!==owner||ack.client_id!==batch.client_id||!ThreadBillAutoPolicy.uuid(ack.message_id)||JSON.stringify(ack.asset_ids)!==JSON.stringify(batch.images.map(x=>x.id)))throw Error('invalid ACK');
   mediaPending.delete(id);
   for(const item of items)DraftMedia.remove(id,item.key);
   if(selected===id&&Input.commitMessage(draft.value).text===body){draft.value='';drafts.delete(id)}
   if(selected===id)setSendStatus('');
   await loadDirectory();if(scope===owner&&selected===id){const n=choice,s=await fetchLiveSnapshot(contact,owner,n);if(s&&scope===owner&&choice===n)renderLiveSnapshot(s,contact,owner,n,{preserve:true})}
  }catch(e){if(scope===owner&&selected===id)setSendStatus('Chưa xác nhận gửi ảnh. Bấm Gửi để thử lại cùng tin.')}
  finally{if(scope===owner){sending=false;updateComposer();if(liveSyncDirty)wakeLiveSync(owner)}}
 }
`;
html=replaceOnce(html," async function signout(){",composer+"\n async function signout(){");
html=replaceOnce(html," function clear(){packageReadyOwner=null;"," function clear(){mediaPending.clear();packageReadyOwner=null;");

// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 window.__ciMedia={
  async command(action,payload){const r=await fetch(origin+'/ci-bridge/'+action,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error'});if(!r.ok)throw Error('bridge request');const x=await r.json();if(!x.ok)throw Error('bridge denied');return x},
  async prepare(payload){return (await this.command('prepare',payload)).paths},
  async upload(path,blob){if(!path.startsWith(account+'/'+room+'/'))throw Error('ticket path');const r=await fetch(origin+'/storage/v1/object/ci-media/'+path,{method:'POST',headers:{...headers,'Content-Type':blob.type,'x-upsert':'false'},body:blob,redirect:'error'});if(!r.ok)throw Error('upload rejected')},
  async finish(payload){return (await this.command('finish',payload)).ack}
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+account);return rows.length===1&&rows[0].actor===account};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==account)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const messageRows=async()=>fetchLocal('/rest/v1/ci_media_message?select=*&body=eq.'+encodeURIComponent(label)+'&order=created_at.asc');
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return (await messageRows()).map(m=>({id:m.id,conversation_id:room,sender_account_id:m.actor,created_at:new Date(m.created_at).toISOString(),body:m.body}))}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const out=[];
  for(const m of await messageRows()){
   const [events,rows]=await Promise.all([fetchLocal('/rest/v1/ci_media_event?message_id=eq.'+m.id),fetchLocal('/rest/v1/ci_media_asset?message_id=eq.'+m.id+'&order=position.asc')]);
   if(events.length!==1||events[0].ack.assets.length!==rows.length)throw Error('incomplete canonical read');
   for(const [i,a] of rows.entries()){const proof=events[0].ack.assets[i];if(a.path!==proof.path||a.sha!==proof.sha||a.position!==i)throw Error('manifest mismatch');
    out.push({id:a.path.split('/').at(-1),message_id:m.id,kind:'image',mime_type:proof.mime,storage_key:a.path,width_px:proof.width,height_px:proof.height,sort_index:i})}
  }return out;
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_media_event'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users}=await read();
 for(const engine of [chromium,webkit])for(let count=1;count<=8;count++){
  const name=engine.name(),label='E4 '+name+' '+count,browser=await engine.launch(),pages=[];
  assert((await ask('begin',name,{n:count})).ok);let lost=false;
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:users[i],peer:users[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',async r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/ci-bridge\/(prepare|finish)$/.test(u.pathname)){
      const action=u.pathname.split('/').at(-1),credential=(await r.request().allHeaders()).authorization?.replace(/^Bearer /,'');
      const x=await ask(action,name,{credential,payload:r.request().postDataJSON()});
      if(action==='finish'&&count===8&&x.ok&&!lost){lost=true;return r.fulfill({status:503,body:'lost ACK'})}
      return r.fulfill({status:x.ok?200:403,contentType:'application/json',body:JSON.stringify(x)});
     }
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const sender=pages[0];await sender.bringToFront();
   const files=await sender.evaluate(async n=>{const out=[];for(let i=0;i<n;i++){const large=n===8&&i===0,canvas=document.createElement('canvas');canvas.width=large?1600:40+i;canvas.height=large?1200:60;const ctx=canvas.getContext('2d');if(large){const data=ctx.createImageData(canvas.width,canvas.height);let seed=12345;for(let p=0;p<data.data.length;p+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data.data[p]=seed>>>24;data.data[p+1]=seed>>>16&255;data.data[p+2]=seed>>>8&255;data.data[p+3]=255}ctx.putImageData(data,0,0)}else{ctx.fillStyle='rgb('+(i*20)+',100,150)';ctx.fillRect(0,0,canvas.width,canvas.height)}const mime=large?'image/jpeg':'image/png';const uri=canvas.toDataURL(mime,.95);out.push({name:'fixture-'+i+(large?'.jpg':'.png'),mimeType:mime,b64:uri.split(',')[1]})}return out},count);
   const buffers=files.map(x=>({name:x.name,mimeType:x.mimeType,buffer:Buffer.from(x.b64,'base64')}));
   if(count===8)assert(buffers[0].buffer.length>=1024*1024,'large image at least 1 MiB');
   await sender.locator('#draft').fill(label);
   // Exercise the real DraftMedia ingestion owner via each source; clipboard/drop events
   // are synthetic browser events with actual JPEG/PNG bytes, not native OS clipboard claims.
   const source=[1,4,8].includes(count)?'paste-files':[2,5].includes(count)?'drop':count===7?'paste-items':'picker';
   if(source==='picker'){
    const chooser=sender.waitForEvent('filechooser');await sender.locator('#mediaBtn').click();await (await chooser).setFiles(buffers);
   }else{
    const accepted=await sender.evaluate(({files,source})=>{
     const blobs=files.map(f=>new File([Uint8Array.from(atob(f.b64),c=>c.charCodeAt(0))],f.name,{type:f.mimeType}));
     const paste=source.startsWith('paste'),target=document.querySelector(paste?'#draft':'#composer');
     const transfer={types:['Files'],files:source==='paste-items'?[]:blobs,items:blobs.map(file=>({kind:'file',type:file.type,getAsFile:()=>file})),getData:()=>''};
     const event=new Event(paste?'paste':'drop',{bubbles:true,cancelable:true});
     Object.defineProperty(event,paste?'clipboardData':'dataTransfer',{value:transfer});
     target.dispatchEvent(event);return event.defaultPrevented;
    },{files,source});
    assert.equal(accepted,true,'attachment event must be consumed');
   }
   await sender.waitForFunction(n=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===n&&!document.querySelector('#composer .send').disabled,count,{timeout:30000});
   assert.equal(await sender.locator('#draft').inputValue(),label);\n   console.error('LOCAL E4 SOURCE '+name+' '+count+' '+source+' staged='+count);\n   await sender.locator('#composer .send').click();
   if(count===8){await sender.getByText('Chưa xác nhận gửi ảnh. Bấm Gửi để thử lại cùng tin.',{exact:true}).waitFor({timeout:30000});assert.equal(await sender.locator('[data-draft-media] .draft-media-item').count(),8);assert.equal(await sender.locator('#draft').inputValue(),label);await sender.locator('#composer .send').click()}
   await sender.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===0&&document.querySelector('#draft').value==='',null,{timeout:30000});
   const {message_id,attempts}=await ask('status',name);assert(/^[0-9a-f-]{36}$/.test(message_id));assert.equal(attempts,count===8?2:1);
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(({s,n})=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===n&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},{s:selector,n:count},{timeout:45000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=1,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(n=>crmCacheStats().durableWrites>=n,count,{timeout:45000});
    const before=await stats(p);assert.equal(before.downloads,count);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:users[i],peer:users[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=count);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{n:count,attempts,largeBytes:count===8?buffers[0].buffer.length:0,sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
