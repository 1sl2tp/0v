// Only new browser composer path; use existing real Auth + exact CHAT owner setup.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const file=process.argv[2],src=readFileSync(file,"utf8");
const begin=src.indexOf('try{\n assert.equal(counts(),"0,0,0");'),end=src.lastIndexOf('}finally{globalThis.fetch=actualFetch}');
assert(begin>0&&end>begin);
const test=`
 const {buildComposerSource}=await import("./composer-source.mjs");
 const {readFileSync}=await import("node:fs");
 const {chromium,webkit}=await import("playwright");
 const local="http://127.0.0.1:8765",name="Khách media mẫu",seed=randomUUID(),caption=prep.body;
 const source=buildComposerSource(readFileSync(process.env.COMPOSER_SOURCE)).html;
 let html=source;
 const patch=(a,b)=>{assert.equal(html.split(a).length,2,"browser exact anchor");html=html.replace(a,()=>b)};
 patch("const mediaOwnerReady=contact=>location.origin==='https://1sl2tp.github.io'", "const mediaOwnerReady=contact=>location.origin==='http://127.0.0.1:8765'");
 patch("const endpoint='https://vtqhbhrkdxirqeqkgylo.supabase.co',publicKey=", "const endpoint='http://127.0.0.1:8765',publicKey=");
 patch(" async function signout(){eraseBillProgress();", " if(location.origin==='http://127.0.0.1:8765'&&new URLSearchParams(location.search).get('sharedintent')==='1'){window.fixtureOffer=targetSession=>sendOwnerMedia(null,{mode:'offer',targetSession});window.fixtureReceive=capsule=>sendOwnerMedia(null,capsule);}\\n async function signout(){eraseBillProgress();");
 // This HTML is fulfilled in ephemeral loopback contexts only. No service worker or real network.
 assert(!html.includes("https://vtqhbhrkdxirqeqkgylo.supabase.co"));
 const mediaRow=()=>{const m=sql("select row_to_json(m) from public.v21_messages m order by created_at desc limit 1");return m?JSON.parse(m):null};
 const assetsFor=m=>m?JSON.parse(sql("select coalesce(jsonb_agg(to_jsonb(a) order by sort_index),'[]'::jsonb) from public.v21_media_assets a where message_id="+q(m.id))):[];
 const rpc=async(n,a)=>{
  const m=mediaRow();
  if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:actor}};
  if(n==='v0_admin_read'){
   if(a.p_kind==='session')return {data:{account_id:actor,role:'admin'}};
   if(a.p_kind==='directory')return {data:{account_id:actor,contacts:[{id:peer,display_name:name,conversation_id:room,contact_group:'other',preview_text:m?m.body:'Tin mẫu',latest_at:m?.created_at||'2026-11-27T00:00:00Z'}]}};
   if(a.p_kind==='thread'&&a.p_conversation_id===room)return {data:{account_id:actor,messages:[{id:seed,conversation_id:room,sender_account_id:peer,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},...(m?[m]:[])]}};
  }
  if(n==='v0_admin_media'&&a.p_conversation_id===room)return {data:{account_id:actor,assets:assetsFor(m)}};
  if(n==='v0_admin_media_revisions'&&a.p_conversation_id===room)return {data:{account_id:actor,room,revisions:a.p_keys.filter(k=>store.has(k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};
  if(n==='v0_admin_send_text')throw Error('unexpected text writer');
  return {error:{code:'PGRST202',message:'fixture unsupported'}};
 };
 const sdk=token=>'('+function(c){
  const {actor,room,user,token}=c,callbacks=[];
  window.fixtureWake=()=>{callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));return callbacks.length};
  window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:user},access_token:token}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__fixtureRPC(n,a),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return window.__fixtureInfo(key)},async download(key){try{return {data:new Blob([new Uint8Array(await window.__fixtureDownload(key))],{type:'image/png'})}}catch{return {error:{message:'fixture download failed'}}}}}}}})};
  const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
   const u=new URL(typeof input==='string'?input:input.url,location.href);
   const owner=u.pathname.match(/^\\/functions\\/v1\\/v21-media-owner-e6\\/(prepare|finish|issue|handoff)$/),upload=u.pathname.match(/^\\/storage\\/v1\\/object\\/v21-media\\/(.+)$/);
   if(!owner&&!upload)return original(input,init);
   if(init?.headers?.Authorization!=='Bearer '+token||init.method!=='POST')throw Error('fixture bearer');
   const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body),token):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert'],mime:init.body.type},token);
   return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
  };
 }.toString()+')('+JSON.stringify({actor,room,user,token})+');';
 const reset=()=>{sql("truncate v21_private.media_0v_shared_intent,v21_private.media_0v_ticket_e5,public.v21_media_assets,v21_private.fixture_message_insert_observer,public.v21_messages");adminSql("delete from storage.objects where bucket_id='v21-media'");store.clear();loseAck=true;reads=0};
 for(const engine of [chromium,webkit]){
  reset();let lostHandoff=true;
  const browser=await engine.launch({headless:true});
  try{
   const ca=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),cb=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const callsA=[],callsB=[],statsA={downloads:0,bytes:0,thread:0},statsB={downloads:0,bytes:0,thread:0};
   async function install(page,token,calls,stats){
    await page.exposeFunction('__fixtureRPC',(n,a)=>{if(n==='v0_admin_read'&&a.p_kind==='thread')stats.thread++;return rpc(n,a)});
    await page.exposeFunction('__fixtureInfo',key=>store.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}});
    await page.exposeFunction('__fixtureDownload',key=>{assert(store.has(key));const v=store.get(key);stats.downloads++;stats.bytes+=v.length;return [...v]});
    await page.exposeFunction('__fixtureMedia',async(action,p,signed)=>{
     assert.equal(signed,token);calls.push(action);
     if(action==='upload'){
      assert.equal(p.upsert,'false');assert.match(p.path,/^[a-f0-9-]{36}\\/[a-f0-9-]{36}\\/[a-f0-9-]{36}$/);
      if(store.has(p.path))return {status:409,payload:{}};
      const data=Buffer.from(p.bytes);store.set(p.path,data);
      sql("insert into storage.objects(id,bucket_id,name,owner_id,version,metadata) values("+[randomUUID(),"v21-media",p.path,user,randomUUID(),JSON.stringify({mimetype:p.mime,size:data.length})].map(q).join(",")+")");
      return {status:200,payload:{}};
     }
     const response=await run(token,action,p);
     if(action==='handoff'&&lostHandoff&&response.ok){lostHandoff=false;return {status:503,payload:{ok:false}}}
     return {status:response.status,payload:await response.json()};
    });
    await page.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
    await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk(token)}));
    await page.route(/^http:\\/\\/127\\.0\\.0\\.1:8765\\/(?:\\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html,headers:{'Content-Security-Policy':"connect-src 'none'; worker-src 'none'; object-src 'none'"}}));
   }
   const a=await ca.newPage(),b=await cb.newPage();await install(a,actual.tokenA,callsA,statsA);await install(b,actual.tokenB,callsB,statsB);
   const url=local+'/?live=1&cachecheck=1&sharedintent=1';
   const ready=p=>p.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),room);
   const open=async p=>{await p.goto(url);await p.locator('#contacts').getByText(name,{exact:true}).click();await ready(p);assert.equal(await p.evaluate(()=>!!navigator.locks&&isSecureContext),true)};
   await open(a);await open(b);
   await a.evaluate(()=>localStorage.setItem('fixture-partition','A'));assert.equal(await b.evaluate(()=>localStorage.getItem('fixture-partition')),null);
   const files=[0,1].map(i=>{const p=new PNG({width:16,height:24});p.data.fill(0);for(let n=0;n<p.data.length;n+=4){p.data[n]=i?150:30;p.data[n+1]=80;p.data[n+2]=120;p.data[n+3]=255}return {name:'fixture-'+i+'.png',mimeType:'image/png',buffer:PNG.sync.write(p)}});
   const choose=async p=>{const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#mediaBtn').click()]);await picker.setFiles(files);await p.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===2&&document.querySelector('#composer').dataset.mediaPending==='false');await p.locator('#draft').fill(caption)};
   await choose(a);assert.equal(await a.evaluate(B=>window.fixtureOffer(B),B),undefined);
   assert.deepEqual(callsA,['issue','handoff']);assert.equal(counts(),"0,0,0");
   await a.reload();await ready(a);await choose(a);
   const capsule=await a.evaluate(B=>window.fixtureOffer(B),B);assert(capsule);assert.equal(capsule.assetIds.length,2);
   assert.deepEqual(callsA,['issue','handoff','handoff']);assert.equal(counts(),"0,0,0");
   await choose(b);
   await b.evaluate(async cap=>{await Promise.all(Array.from({length:20},()=>window.fixtureReceive(cap)))},capsule);
   assert.deepEqual(callsB,['prepare','upload','upload','finish']);assert.equal(counts(),"1,2,1");
   const before=reads;
   await b.reload();await ready(b);await choose(b);
   await b.evaluate(cap=>window.fixtureReceive(cap),capsule);
   assert.deepEqual(callsB,['prepare','upload','upload','finish','prepare','finish']);assert.equal(reads,before);assert.equal(counts(),"1,2,1");
   const m=mediaRow();assert.equal(m.client_id,capsule.key);assert.equal(m.body,caption);
   for(const p of [a,b]){
    await p.bringToFront();await p.evaluate(()=>window.fixtureWake());
    await p.waitForFunction(id=>{const n=document.querySelectorAll('[data-live-message-id="'+id+'"]');return n.length===1&&n[0].querySelectorAll('[data-image-state=ready] img').length===2&&[...n[0].querySelectorAll('[data-image-state=ready] img')].every(x=>x.complete&&x.naturalWidth>0)},m.id);
    assert.equal(await p.locator('[data-live-pending=true]').count(),0);
   }
   console.log("COMPOSER BROWSER PASS "+engine.name()+": real browser storage/locks and picker, independently signed A/B, lost handoff and finish ACK/F5, 20 repeats, one canonical row/two images in both contexts. Explicit test-only entry; physical E4 pending.");
   await ca.close();await cb.close();
  }finally{await browser.close()}
 }
`;
writeFileSync(file,src.slice(0,begin)+"try{\n"+test+src.slice(end));
