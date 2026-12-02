// Only new browser composer path; use existing real Auth + exact CHAT owner setup.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const file=process.argv[2],src=readFileSync(file,"utf8");
const begin=src.indexOf('try{\n assert.equal(counts(),"0,0,0");'),end=src.lastIndexOf('}finally{globalThis.fetch=actualFetch}');
assert(begin>0&&end>begin);
const test=`
 // The release HTML itself is the test input; no extracted composer functions.
 const {readFileSync}=await import("node:fs");
 const {chromium,webkit}=await import("playwright");
 const local="http://127.0.0.1:8765",name="Khách media mẫu",seed=randomUUID(),caption=prep.body;
 const raw=readFileSync(process.env.COMPOSER_SOURCE),source=raw.toString();\n assert.equal(createHash("sha1").update("blob "+raw.length+"\\0").update(raw).digest("hex"),"f266c1b29483b8a82f56001d633066e31cef2763");
 let html=source;
 const patch=(a,b)=>{assert.equal(html.split(a).length,2,"browser exact anchor");html=html.replace(a,()=>b)};
 patch("const mediaOwnerReady=contact=>location.origin==='https://1sl2tp.github.io'", "const mediaOwnerReady=contact=>location.origin==='http://127.0.0.1:8765'");
 patch("const endpoint='https://vtqhbhrkdxirqeqkgylo.supabase.co',publicKey=", "const endpoint='http://127.0.0.1:8765',publicKey=");
 // No function entry bypass; exercise actual buttons/dialogs.\n const disabledHTML=html;\n patch("const sharedMediaReleaseEnabled=false;","const sharedMediaReleaseEnabled=true;");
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
   const owner=u.pathname.match(/^\\/functions\\/v1\\/v21-media-owner-e6\\/(prepare|finish|issue|handoff|receipt|capability)$/),upload=u.pathname.match(/^\\/storage\\/v1\\/object\\/v21-media\\/(.+)$/);
   if(!owner&&!upload)return original(input,init);
   if(init?.headers?.Authorization!=='Bearer '+token||init.method!=='POST')throw Error('fixture bearer');
   const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body),token):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert'],mime:init.body.type},token);
   return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
  };
 }.toString()+')('+JSON.stringify({actor,room,user,token})+');';
 const reset=()=>{sql("truncate v21_private.media_0v_shared_intent,v21_private.media_0v_ticket_e5,public.v21_media_assets,v21_private.fixture_message_insert_observer,public.v21_messages");adminSql("delete from storage.objects where bucket_id='v21-media'");store.clear();loseAck=true;reads=0};
 for(const engine of [chromium,webkit]){
  reset();let lostHandoff=false,denyCapability=false;
  const browser=await engine.launch({headless:true});
  try{
   const ca=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),cb=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const callsA=[],callsB=[],statsA={downloads:0,bytes:0,thread:0},statsB={downloads:0,bytes:0,thread:0};
   async function install(page,token,calls,stats,documentHTML=html){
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
     if(action==='capability'&&denyCapability)return {status:404,payload:{ok:false}};\n     const response=await run(token,action,p);
     if(action==='handoff'&&lostHandoff&&response.ok){lostHandoff=false;return {status:503,payload:{ok:false}}}
     return {status:response.status,payload:await response.json()};
    });
    await page.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
    await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk(token)}));
    await page.route(/^http:\\/\\/127\\.0\\.0\\.1:8765\\/(?:\\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:documentHTML,headers:{'Content-Security-Policy':"connect-src 'none'; worker-src 'none'; object-src 'none'"}}));
   }
   const a=await ca.newPage(),b=await cb.newPage();await install(a,actual.tokenA,callsA,statsA);await install(b,actual.tokenB,callsB,statsB);
   const url=local+'/?live=1&cachecheck=1&sharedintent=1'; // malicious query cannot enable the OFF build
   const ready=p=>p.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),room);
   const open=async p=>{await p.goto(url);await p.locator('#contacts').getByText(name,{exact:true}).click();await ready(p);assert.equal(await p.evaluate(()=>!!navigator.locks&&isSecureContext),true)};
   // Default release build remains dormant even if a query tries to enable it.
   const off=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),offPage=await off.newPage(),offCalls=[];
   await install(offPage,actual.tokenA,offCalls,{downloads:0,bytes:0,thread:0},disabledHTML);await open(offPage);
   assert.equal(await offPage.locator('[data-shared-media-action]').count(),0);assert.deepEqual(offCalls,[]);
   await off.close();
   await open(a);await open(b);
   const menu=p=>p.locator('.conversation>.panel-head>[data-shared-media-action]');
   const dialog=p=>p.getByRole('dialog',{name:'Chuyển gửi giữa thiết bị'});
   denyCapability=true;await menu(a).click();await a.getByText('Máy chủ chưa hỗ trợ chuyển gửi an toàn. Không gửi hoặc chuyển quyền.',{exact:true}).waitFor();
   assert.equal(await dialog(a).count(),0);assert.deepEqual(callsA,['capability']);assert.equal(counts(),"0,0,0");
   denyCapability=false;
   const files=[0,1].map(i=>{const p=new PNG({width:16,height:24});p.data.fill(0);for(let n=0;n<p.data.length;n+=4){p.data[n]=i?150:30;p.data[n+1]=80;p.data[n+2]=120;p.data[n+3]=255}return {name:'fixture-'+i+'.png',mimeType:'image/png',buffer:PNG.sync.write(p)}});
   const choose=async p=>{const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#mediaBtn').click()]);await picker.setFiles(files);await p.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===2&&document.querySelector('#composer').dataset.mediaPending==='false');await p.locator('#draft').fill(caption)};
   await choose(a);await choose(b);
   await menu(b).click();await dialog(b).waitFor();
   const target=await dialog(b).getByRole('textbox',{name:'Mã phiên thiết bị này'}).inputValue();assert.equal(target,B);
   await dialog(b).getByRole('button',{name:'Đóng',exact:true}).click();
   await menu(a).click();await dialog(a).waitFor();
   await dialog(a).getByRole('textbox',{name:'Mã phiên thiết bị nhận'}).fill(target);
   await dialog(a).getByRole('button',{name:'Chuyển quyền gửi',exact:true}).click();
   const capsuleDialog=a.getByRole('dialog',{name:'Mã chuyển gửi',exact:true});
   await capsuleDialog.waitFor();const code=await capsuleDialog.getByRole('textbox',{name:'Mã chuyển gửi'}).inputValue(),capsule=JSON.parse(code);
   assert.deepEqual(Object.keys(capsule).sort(),['assetIds','key','mode']);assert.equal(capsule.assetIds.length,2);assert.equal(counts(),"0,0,0");
   assert.deepEqual(callsA,['capability','capability','issue','handoff']);await capsuleDialog.getByRole('button',{name:'Đóng',exact:true}).click();
   await menu(b).click();await dialog(b).waitFor();await dialog(b).getByRole('textbox',{name:'Mã chuyển gửi nhận được'}).fill(code);
   await dialog(b).getByRole('button',{name:'Nhận và gửi',exact:true}).click();
   await b.getByText(/Chưa xác nhận gửi ảnh/).waitFor();assert.equal(counts(),"1,2,1");assert.deepEqual(callsB,['capability','capability','prepare','upload','upload','finish']);
   const before=reads;
   // A's UI checks canonical receipt using the same explicit offer after reload/reselect.
   await a.reload();await ready(a);await choose(a);await menu(a).click();await dialog(a).waitFor();
   await dialog(a).getByRole('textbox',{name:'Mã phiên thiết bị nhận'}).fill(target);
   await dialog(a).getByRole('button',{name:'Chuyển quyền gửi',exact:true}).click();
   await a.waitForFunction(()=>document.querySelector('#draft').value===''&&document.querySelectorAll('[data-draft-media] .draft-media-item').length===0);
   assert.deepEqual(callsA,['capability','capability','issue','handoff','capability','receipt']);
   assert.equal(reads,before);assert.equal(counts(),"1,2,1");
   const m=mediaRow();assert.equal(m.client_id,capsule.key);assert.equal(m.body,caption);
   await a.waitForFunction(id=>document.querySelectorAll('[data-live-message-id="'+id+'"]').length===1,m.id);
   const journal=JSON.parse(await a.evaluate(()=>localStorage.getItem('0v.action.text.v1')));assert(Number.isFinite(Object.values(journal)[0].ackAt));
   console.log("RELEASE UI CAPABILITY PASS "+engine.name()+": exact release HTML OFF despite query, unsupported owner fails closed, isolated enabled build uses actual dialogs/inputs with verified session, canonical ACK A clears only after read-only receipt, one writer, no production network. Native E4 still pending.");
   await ca.close();await cb.close();
  }finally{await browser.close()}
 }
`;
let out=src.slice(0,begin)+"try{\n"+test+src.slice(end);
const replaceSetup=(a,b)=>{assert.equal(out.split(a).length,2,"exact setup anchor");out=out.replace(a,()=>b)};
replaceSetup('import {buildAdmissionSQL,sharedKey} from "./admission.mjs";','import {buildAdmissionSQL,sharedKey} from "./admission.mjs";\nimport {addReceiptSQL} from "./receipt-source.mjs";\nimport {addCapabilitySQL} from "./capability-source.mjs";');
replaceSetup('buildAdmissionSQL(source)+";commit;"','addCapabilitySQL(addReceiptSQL(buildAdmissionSQL(source)))+";commit;"');
writeFileSync(file,out);
const handler=process.argv[3];
const {addReceiptHandler}=await import("./receipt-source.mjs");
const {addCapabilityHandler}=await import("./capability-source.mjs");
writeFileSync(handler,addCapabilityHandler(addReceiptHandler(readFileSync(handler,"utf8"))));
