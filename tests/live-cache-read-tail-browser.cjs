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
 const assets=[1,2].map(i=>({id:'50000000-0000-4000-8000-00000000000'+i,message_id:ids[i],kind:'image',mime_type:'image/png',storage_key:'fixture/image'+i+'.png',width_px:48,height_px:96,sort_index:0}));
 const f=window.fixture={seen:[],downloads:0,bytes:0,metadata:0,batches:0,confirmed:false};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin}}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(){return this},subscribe(){return this}}},removeChannel(){},storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {async info(key){if(!assets.some(a=>a.storage_key===key))throw Error('wrong image');f.metadata++;if(f.parityMode==='deny')return {error:{statusCode:'403'}};if(f.parityMode==='missing')return {data:{}};if(f.parityMode==='hold')await new Promise(resolve=>window.fixtureReleaseParity=resolve);return {data:{metadata:{eTag:(f.parityMode==='mismatch'?'different-':'fixture-')+key}}}},async download(key){if(!assets.some(a=>a.storage_key===key))throw Error('wrong image');f.downloads++;const canvas=document.createElement('canvas');canvas.width=48;canvas.height=96;canvas.getContext('2d').fillRect(0,0,48,96);const data=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));f.bytes+=data.size;return {data}}}}},async rpc(name,args){
 if(name==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
 if(name==='v0_admin_read'){if(args.p_kind==='session')return {data:{account_id:admin,role:'admin'}};if(args.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:peer,display_name:'Hội thoại cache mẫu',conversation_id:room,contact_group:'other',preview_text:'Đã nhận hàng',latest_at:at(4),read_ack_supported:true,last_read_at:f.confirmed?at(3):at(0),unread_count:f.confirmed?0:3,has_unread:!f.confirmed}]}};if(args.p_kind==='thread'&&args.p_conversation_id===room)return {data:{account_id:admin,messages}}}
 if(name==='v0_admin_media'&&args.p_conversation_id===room)return {data:{account_id:admin,assets}};
 if(name==='v0_admin_media_revisions'){if(args.p_conversation_id!==room)throw Error('wrong room');f.batches++;return {data:{account_id:admin,room,revisions:args.p_keys.filter(k=>assets.some(a=>a.storage_key===k)).map(path=>({path,etag:'fixture-'+path,version:''}))}}}
 if(name==='v0_admin_mark_seen'){if(args.p_conversation_id!==room)throw Error('wrong room');f.seen.push(args.p_message_ids);if(!ids.slice(0,3).every(id=>args.p_message_ids.includes(id)))return {data:{account_id:admin,conversation_id:room,last_read_at:at(0),unread_count:3}};await new Promise(resolve=>window.fixtureReleaseSeen=resolve);f.confirmed=true;return {data:{account_id:admin,conversation_id:room,last_read_at:at(3),unread_count:0}}}
 throw Error('unexpected RPC '+name)
 }})};
}.toString()+')('+[admin,peer,room,ids].map(JSON.stringify).join(',')+');';
(async()=>{for(const engine of [chromium,webkit]){const browser=await engine.launch();try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
 await page.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.goto(origin+'?live=1&cachecheck=1&metabatch=1&cacheparity=1&apicheck=1');
 const contact=page.locator('#contacts').getByText('Hội thoại cache mẫu',{exact:true});
 await contact.waitFor({state:'visible'});assert.equal((await page.evaluate(()=>window.crmCacheParity())).status,'open-chat');
 await page.waitForFunction(()=>window.crmCacheStats?.().ram.prepareCalls===2&&window.fixture?.downloads===2,{},{timeout:20000});
 await page.waitForFunction(()=>window.crmCacheStats?.().ram.bytes>0&&window.fixture?.bytes>0);
 const warm=await page.evaluate(()=>({downloads:fixture.downloads,bytes:fixture.bytes,stats:crmCacheStats(),srcs:[...document.querySelectorAll('#messages [data-image-state=ready] img')].map(x=>x.src)}));
 await contact.click();
 await page.locator('#messages [data-live-message-id="'+ids[3]+'"]').waitFor({state:'attached'});
 await page.waitForFunction(()=>document.querySelectorAll('#messages [data-image-state=ready]').length===2,{},{timeout:10000});
 const opened=await page.evaluate(()=>({downloads:fixture.downloads,bytes:fixture.bytes,stats:crmCacheStats(),srcs:[...document.querySelectorAll('#messages [data-image-state=ready] img')].map(x=>x.src)}));
 assert.equal(opened.downloads,warm.downloads);assert.equal(opened.bytes,warm.bytes);
 await page.waitForFunction(()=>typeof window.fixtureReleaseSeen==='function',{},{timeout:15000});
 assert.deepEqual((await page.evaluate(()=>fixture.seen.at(-1))).sort(),ids.slice(0,3).sort());
 assert.equal(await page.locator('.contact[data-id="'+peer+'"] .unread-count').textContent(),'3');
 await page.evaluate(()=>window.fixtureReleaseSeen());
 await page.waitForFunction(()=>!document.querySelector('.contact .unread-count'));
 await page.locator('.conversation .panel-head [data-go=contacts]').evaluate(e=>e.click());
 await contact.click();
 await page.waitForFunction(()=>document.querySelectorAll('#messages [data-image-state=ready]').length===2,{},{timeout:10000});
 const reopened=await page.evaluate(()=>({downloads:fixture.downloads,bytes:fixture.bytes,stats:crmCacheStats(),srcs:[...document.querySelectorAll('#messages [data-image-state=ready] img')].map(x=>x.src)}));
 assert.equal(reopened.downloads,opened.downloads);assert.equal(reopened.bytes,opened.bytes);assert.deepEqual(reopened.srcs,opened.srcs);assert.equal(reopened.stats.ram.prepareCalls,opened.stats.ram.prepareCalls);assert.equal(reopened.stats.ram.displayCreated,2);assert(reopened.stats.ram.decodedBytes<=24*1024*1024);console.log('CACHE-RESOLVE-03 '+engine.name()+' stable URL/reuse',JSON.stringify({displayCreated:reopened.stats.ram.displayCreated,displayReuse:reopened.stats.ram.displayReuse,decodedBytes:reopened.stats.ram.decodedBytes}));
 await page.waitForFunction(()=>crmCacheStats().durableWrites===2&&crmCacheStats().displayReadyCount>=2,{},{timeout:15000});
 // Reopening retains ready image DOM; that alone does not mean Main has committed navigation/saveView.
 await page.waitForFunction(({account,contact})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===contact},{account:admin,contact:peer},{timeout:15000});
 assert.equal(await page.evaluate(account=>JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)).contact,admin),peer);
 await page.reload();
 try{await page.waitForFunction(()=>document.querySelectorAll('#messages [data-image-state=ready]').length===2&&window.crmCacheStats?.().displayReadyCount>=2,{},{timeout:20000})}catch(error){
  console.error('CACHE-ROOM F5 diagnostic '+engine.name(),JSON.stringify(await page.evaluate(account=>({view:JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null'),room:document.querySelector('#messages')?.dataset.liveRoom,tiles:[...document.querySelectorAll('#messages [data-image-state]')].map(t=>({state:t.dataset.imageState,complete:t.querySelector('img')?.complete,width:t.querySelector('img')?.naturalWidth})),stats:window.crmCacheStats?.(),fixture:{downloads:window.fixture?.downloads,batches:window.fixture?.batches,metadata:window.fixture?.metadata}}),admin)));throw error
 }

 // QUICK-MESSAGE-01: exercise actual live popup, create a synthetic template, reload, select it.
 const qdraft=page.locator('#draft'),qdialog=()=>page.locator('dialog[open]');
 await qdraft.fill('/');
 await qdialog().getByRole('button',{name:'Quản lý mẫu tin nhắn',exact:true}).click();
 await qdialog().getByRole('button',{name:'Tạo mẫu mới',exact:true}).click();
 await qdialog().getByLabel('Lệnh (không có dấu /)',{exact:true}).fill('kiemthu');
 await qdialog().getByLabel('Nội dung tin nhắn',{exact:true}).fill('Mẫu kiểm thử F5');
 await qdialog().getByRole('button',{name:'Lưu mẫu',exact:true}).click();
 await qdialog().getByRole('button',{name:'/kiemthu · Sửa / xóa',exact:true}).waitFor();
 await qdialog().getByRole('button',{name:'Đóng',exact:true}).click();
 await qdraft.fill('');
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('#app')?.dataset.screen==='chat'&&!document.querySelector('#composer')?.inert);
 await qdraft.fill('/');
 await qdialog().getByRole('button',{name:'/kiemthu · Mẫu kiểm thử F5',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#draft')?.value==='Mẫu kiểm thử F5');
 await qdraft.fill('');
 await page.waitForFunction(()=>document.querySelectorAll('#messages [data-image-state=ready]').length===2&&window.crmCacheStats?.().displayReadyCount>=2);
 console.log('QUICK-MESSAGE-01 '+engine.name()+' actual UI F5 template restore/insert passed (synthetic)');
 const restored=await page.evaluate(()=>({stats:crmCacheStats(),downloads:fixture.downloads,batches:fixture.batches,metadata:fixture.metadata}));
 assert.equal(restored.downloads,0);assert.equal(restored.batches,1);assert.equal(restored.metadata,0);assert.equal(restored.stats.batchHits,2);assert.equal(restored.stats.ram.decodeCount,2);assert(restored.stats.displayReadyCount>=2);
 console.log('CACHE-ROOM '+engine.name()+' real HTML F5 two groups',JSON.stringify({batches:restored.batches,metadata:restored.metadata,downloads:restored.downloads,batchMs:restored.stats.batchMs,decodeMs:restored.stats.ram.decodeMs,prepareMs:restored.stats.ram.prepareMs,displayReadyMs:restored.stats.displayReadyMs,displayRequestMs:restored.stats.displayRequestMs,displayReadyCount:restored.stats.displayReadyCount}));
 // CACHE-RESOLVE-04b: same tab, same persisted room and durable image inventory; only query flag changes.
 const sample=()=>page.evaluate(()=>{const s=crmCacheStats(),m=document.querySelector('#messages');return {messages:[...m.querySelectorAll('[data-live-message-id]')].map(e=>e.dataset.liveMessageId),tiles:[...m.querySelectorAll('[data-image-state=ready]')].map(t=>{const r=t.getBoundingClientRect();return {width:r.width,height:r.height,ready:t.querySelector('img')?.complete&&t.querySelector('img')?.naturalWidth>0}}),top:m.scrollTop,max:m.scrollHeight-m.clientHeight,viewport:m.clientHeight,downloads:fixture.downloads,bytes:fixture.bytes,batch:fixture.batches,metadata:fixture.metadata,hits:s.durableHits,readBytes:s.durableReadBytes,decode:s.ram.decodeCount,decodeMs:s.ram.decodeMs,readyMs:s.displayReadyMs,requestMs:s.displayRequestMs,readyCount:s.displayReadyCount}});
 const waitRestored=async()=>{await page.waitForFunction(()=>document.querySelectorAll('#messages [data-image-state=ready]').length===2&&window.crmCacheStats?.().displayReadyCount>=2,{},{timeout:20000});await page.waitForFunction(()=>{const m=document.querySelector('#messages');return m&&Math.abs(m.scrollHeight-m.clientHeight-m.scrollTop)<=2},{},{timeout:10000})};
 const baselineOn=await sample(),reports=[];
 for(const mode of ['0','1']){await page.goto(origin+'?live=1&cachecheck=1&cacheparity=1&apicheck=1&metabatch='+mode);await waitRestored();const q=await sample();assert.deepEqual(q.messages,baselineOn.messages);assert.deepEqual(q.tiles,baselineOn.tiles);assert.equal(q.tiles.length,2);assert(q.tiles.every(t=>t.ready));assert.equal(q.downloads,0);assert.equal(q.bytes,0);assert.equal(q.hits,2);assert.equal(q.decode,2);assert(Math.abs(q.max-q.top)<=2);assert.equal(q.batch,mode==='1'?1:0);assert.equal(q.metadata,mode==='1'?0:2);reports.push({mode,...q})}
 assert.equal(reports[0].readBytes,reports[1].readBytes);assert.equal(reports[0].max,reports[1].max);assert.equal(reports[0].viewport,reports[1].viewport);
 console.log('CACHE-RESOLVE-04b same-room F5 off/on '+engine.name(),JSON.stringify(reports.map(({messages,tiles,...q})=>({...q,messages:messages.length,tiles:tiles.length}))));
 const stageReport=await page.evaluate(()=>({stats:crmCacheStats(),tiles:[...document.querySelectorAll('#messages [data-image-state=ready]')].map(t=>({phase:t.dataset.imagePhase,complete:t.querySelector('img')?.complete,width:t.querySelector('img')?.naturalWidth,hidden:t.querySelector('[data-fixed-image-status]')?.hidden})),queued:document.querySelectorAll('#messages [data-live-fixed-image][data-media-paint-pending]').length}));
 assert.equal(stageReport.tiles.length,2);assert(stageReport.tiles.every(t=>t.phase==='ready'&&t.complete&&t.width>0&&t.hidden));assert.equal(stageReport.queued,0);assert(stageReport.stats.phases.cache?.count>=2);assert(stageReport.stats.phases.decode?.count>=2);assert(stageReport.stats.phases.paint?.count>=2);
 const layout=await page.evaluate(async()=>{
  const {Message,ContentAPI,MediaController,ScrollController}=window.__fixtureOwners();
  const row=(p,t,mode='chat',kind='text',day='d')=>({dataset:{contentParty:p,contentTime:t,contentMode:mode,contentKind:kind,messageDay:day}});
  const results=[];for(const minute of [0,5,10,11]){const a=row('A','09:00','document'),b=row('A','09:'+String(minute).padStart(2,'0'));const shared=Message.flow(a,b);results.push([b.dataset.messageRhythm,shared,a.dataset.contentTimeShared||null,b.dataset.contentContinuation||null,b.dataset.contentTime])}
  const a=row('A','09:00'),b=row('B','09:01');Message.flow(a,b);const turn=b.dataset.messageRhythm;const media=row('A','09:00','chat','media');const mediaShared=Message.flow(a,media);
  const cross=row('A','09:01','document','text','next');Message.flow(a,cross);
  const call=row('A','09:01');call.dataset.liveCallback='true';Message.flow(a,call);
  const host=document.createElement('div');host.dataset.liveFixedImage='true';host.style.cssText='position:fixed;top:0;left:0;width:240px;pointer-events:none;z-index:-1';const g=MediaController.fixedGallery([{width:48,height:96}],()=>{});host.append(g.grid);document.body.append(host);const t=g.tiles[0],rect=()=>{const r=t.getBoundingClientRect();return [r.width,r.height]},before=rect(),writer=ScrollController.writeSerial;
  MediaController.fixedImageState(t,'loading');MediaController.fixedImagePhase(t,'cache');const cacheLabel=t.querySelector('[data-fixed-image-status]').textContent;
  const canvas=document.createElement('canvas');canvas.width=48;canvas.height=96;canvas.getContext('2d').fillRect(0,0,48,96);const src=canvas.toDataURL('image/png');await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixed img timeout')),5000);MediaController.fixedImageState(t,'ready',{src,width:48,height:96,lazy:false,onDisplayReady:()=>{clearTimeout(timer);resolve()},onDisplayError:()=>{clearTimeout(timer);reject(Error('fixed img error'))}})});
  const after=rect(),ready=t.dataset.imageState,phase=t.dataset.imagePhase;
  const invalid=MediaController.fixedGallery([{width:48,height:96}],()=>{});host.append(invalid.grid);const e=invalid.tiles[0];await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixed error timeout')),5000);MediaController.fixedImageState(e,'ready',{src:'data:image/png;base64,invalid',width:48,height:96,lazy:false,onDisplayReady:()=>{clearTimeout(timer);reject(Error('invalid marked ready'))},onDisplayError:()=>{clearTimeout(timer);resolve()}})});
  const error=e.dataset.imageState;host.remove();const prose=ContentAPI.create('Một đoạn văn ngắn có từ cuối dòng.');return {results,turn,mediaShared,mediaContinuation:media.dataset.contentContinuation||null,cross:cross.dataset.messageRhythm,call:call.dataset.messageRhythm,short:ContentAPI.presentation('Ok em.'),long:ContentAPI.presentation('Dòng nội dung '.repeat(25)),prose:prose.dataset.contentWrap,before,after,ready,phase,error,cacheLabel,writerDelta:ScrollController.writeSerial-writer}
 });
 assert.deepEqual(layout.results,[['run',true,'true','true','09:00'],['run',false,null,null,'09:05'],['run',false,null,null,'09:10'],['break',false,null,null,'09:11']]);assert.equal(layout.turn,'turn');assert.equal(layout.mediaShared,false);assert.equal(layout.mediaContinuation,null);assert.equal(layout.cross,'break');assert.equal(layout.call,'break');assert.equal(layout.short,'chat');assert.equal(layout.long,'document');assert.equal(layout.prose,'prose');assert.deepEqual(layout.before,layout.after);assert.equal(layout.ready,'ready');assert.equal(layout.phase,'ready');assert.equal(layout.error,'error');assert.equal(layout.cacheLabel,'Đọc ảnh đã lưu…');
 console.log('CACHE-RESOLVE-04c / CONTENT-FLOW-02 '+engine.name(),JSON.stringify({phases:stageReport.stats.phases,tiles:stageReport.tiles,layout}));
 const parity=await page.evaluate(async()=>{const before={downloads:fixture.downloads,bytes:fixture.bytes};const out=[];for(const mode of ['ok','mismatch','deny','missing']){fixture.parityMode=mode;out.push(await crmCacheParity())}fixture.parityMode='ok';return {out,before,after:{downloads:fixture.downloads,bytes:fixture.bytes}}});
 assert.deepEqual(parity.out.map(x=>x.status),['pass','fail','fail','fail']);assert.equal(parity.out[0].matched,2);assert.equal(parity.out[1].mismatch,2);assert.equal(parity.out[2].denied,2);assert.equal(parity.out[3].missing,2);assert(parity.out.every(x=>x.sample===2&&x.rpcCalls===1&&x.sdkCalls===2));assert.deepEqual(parity.before,parity.after);assert(!JSON.stringify(parity.out).includes('fixture/'));assert(!JSON.stringify(parity.out).includes('fixture-'));
 const wrap=await page.evaluate(()=>{const {ContentAPI}=window.__fixtureOwners(),samples=['Chiều em qua lấy 110 thùng hàng của chị nhé.','Danh sách hàng hôm nay cần giao trước buổi chiều, chị kiểm tra số lượng giúp em.','Mặt hàng 454g số lượng 110 thùng, tổng 1.824.000 đ.','https://example.test/'+ 'x'.repeat(85),'Tiếng Việt đầy đủ dấu 😀 và hàng mới về.'],host=document.createElement('div');host.style.cssText='position:fixed;left:-2000px;top:0;font-size:16px;line-height:26px';document.body.append(host);try{const results=[];for(const width of [240,290,340,620]){host.style.width=width+'px';for(const sample of samples){const node=ContentAPI.create(sample);host.replaceChildren(node);const rect=node.getBoundingClientRect(),computed=getComputedStyle(node),overflow=node.scrollWidth>node.clientWidth+1;const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),lines=new Map();while(walker.nextNode()){const t=walker.currentNode;for(const m of t.data.matchAll(/\S+/gu)){const r=document.createRange();r.setStart(t,m.index);r.setEnd(t,m.index+m[0].length);for(const box of r.getClientRects()){const y=Math.round(box.top);lines.set(y,(lines.get(y)||0)+1)}}}results.push({width,mode:computed.textWrapStyle||computed.textWrap,lines:lines.size,last:[...lines.values()].at(-1)||0,overflow,textPreserved:node.textContent===sample})}}return {supported:CSS.supports('text-wrap','pretty'),results}}finally{host.remove()}});
 assert(wrap.results.every(x=>!x.overflow&&x.textPreserved));console.log('CONTENT-FLOW-02 wrapping sample '+engine.name(),JSON.stringify(wrap));
 await page.evaluate(()=>{fixture.parityMode='hold';window.fixtureParityPending=crmCacheParity()});await page.waitForFunction(()=>typeof window.fixtureReleaseParity==='function');assert.equal((await page.evaluate(()=>crmCacheParity())).status,'busy');await page.locator('.conversation .panel-head [data-go=contacts]').evaluate(e=>e.click());const cancelled=await page.evaluate(async()=>{window.fixtureReleaseParity();return await window.fixtureParityPending});assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.matched,0);console.log('CACHE-RESOLVE-04a '+engine.name(),JSON.stringify({reports:parity.out,cancelled,downloadDelta:parity.after.downloads-parity.before.downloads}));
 // GEO-MOBILE-01 / RULE-AUDIT-01: live route evidence, never log contact IDs or message contents.
 const matrix=[],originalViewport=page.viewportSize();
 const capture=async label=>page.evaluate(label=>{
  const {Geometry,FamilyRegistry,auditGeometry,readOwnerRuntime}=window.__fixtureOwners(),app=document.querySelector('#app'),visible=e=>!!e&&e.getClientRects().length>0&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility!=='hidden';
  const boxes={};for(const [name,selector,parent] of [['directory','.directory','#app'],['directoryHeader','.directory>.panel-head','.directory'],['contacts','#contacts','.directory'],['conversation','.conversation','#app'],['chatHeader','.conversation>.panel-head','.conversation'],['chatView','.conversation>.chat-view','.conversation'],['messages','#messages','.conversation'],['frame','.composer-frame','.conversation'],['composer','#composer','.composer-frame'],['draft','#draft','#composer'],['S4','[data-scroll-s4]',null]]){
   const e=document.querySelector(selector),p=parent&&document.querySelector(parent);if(!visible(e))continue;const r=Geometry.rect(e),cs=getComputedStyle(e);boxes[name]={width:r.width,height:r.height,inside:p&&visible(p)?Geometry.inside(p,e):null,slot:e.dataset.uiSlot||null,parent:e.dataset.parentApi||null,profile:e.dataset.layoutProfile||e.dataset.inputKind||null,overflowX:e.scrollWidth-e.clientWidth,overflowY:e.scrollHeight-e.clientHeight,position:cs.position}
  }
  const audited=new Set(FamilyRegistry.auditNodes()),s4=document.querySelector('[data-scroll-s4]'),raw=s4?[...s4.querySelectorAll('button,select')]:[];
  const probe=fn=>{try{return {available:true,value:fn()}}catch(e){return {available:false,error:e.name}}};
  const owner=probe(()=>readOwnerRuntime().length),family=probe(()=>{const a=FamilyRegistry.audit();return {total:a.total,issues:a.issues.length,pending:a.pending.length,counts:a.counts,missingParent:a.issues.filter(x=>x.status==='MISSING-PARENT').length}}),geo=probe(()=>{const a=auditGeometry();return {checks:a.checks.length,issues:a.issues.reduce((out,x)=>(out[x.code]=(out[x.code]||0)+1,out),{})}});
  return {label,screen:app.dataset.screen,width:innerWidth,height:innerHeight,boxes,owner,family,geo,publicAudit:{family:typeof window.familyAudit==='function',owner:typeof window.ownerAudit==='function',geometry:typeof window.auditGeometry==='function'},diagnostic:{exists:!!s4,controls:raw.length,inAudit:raw.filter(e=>audited.has(e)).length,declared:raw.filter(e=>!!e.dataset.parentApi).length,labels:raw.map(e=>e.getAttribute('aria-label')||e.textContent)}}
 },label);
 try{for(const [width,height] of [[320,844],[375,844],[390,844],[430,844],[768,844],[844,390]]){
  await page.setViewportSize({width,height});
  await page.locator('.conversation .panel-head [data-go=contacts]').evaluate(e=>e.click());
  await page.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts');
  await page.evaluate(async()=>{for(let i=0;i<6;i++)await new Promise(requestAnimationFrame)});
  const dir=await capture('directory');assert(dir.boxes.directory&&dir.boxes.contacts);matrix.push(dir);
  await contact.evaluate(e=>e.click());await page.waitForFunction(()=>document.querySelector('#app').dataset.screen==='chat'&&document.querySelector('#messages [data-image-state=ready]'));
  await page.evaluate(async()=>{for(let i=0;i<6;i++)await new Promise(requestAnimationFrame)});
  const chat=await capture('chat');assert(chat.boxes.conversation&&chat.boxes.messages&&chat.boxes.frame&&chat.boxes.draft);matrix.push(chat);
 }}finally{await page.setViewportSize(originalViewport)}
 assert.equal(matrix.length,12);for(const row of matrix){assert(row.owner.available&&row.owner.value>0&&row.family.available&&row.geo.available,JSON.stringify(row));assert.equal(row.family.value.missingParent,0);assert(row.publicAudit.family&&row.publicAudit.owner&&row.publicAudit.geometry);assert.deepEqual(row.diagnostic.labels,['Tình huống đo S4','Bắt đầu đo','Dừng đo','Sao chép kết quả','Tắt S4','Đối chiếu metadata (tối đa 8 ảnh)','Sao chép đối chiếu','C1 · Mốc trước','C1 · Mốc sau','C1 · Đo sau F5','Sao chép C1']);assert.equal(row.diagnostic.controls,11);assert.equal(row.diagnostic.inAudit,11);assert.equal(row.diagnostic.declared,11);assert.deepEqual(row.geo.value.issues,{})}assert(matrix.every(r=>Object.values(r.boxes).every(b=>Number.isFinite(b.width)&&Number.isFinite(b.height)&&b.width>0&&b.height>0)));
 // Registry initialization, S4 coverage and geometry are gated. Other unresolved classification issues remain reported.
 const privacy=await page.evaluate(()=>{const f=window.familyAudit(),o=window.ownerAudit(),g=window.auditGeometry(),{FamilyRegistry}=window.__fixtureOwners();const root=document.querySelector('#app'),probe=document.createElement('span');Object.assign(probe.dataset,{family:'Typography',parentApi:'Fake',familyStatus:'DECLARED',typeRole:'body'});root.append(probe);let caught=false;try{caught=FamilyRegistry.audit().issues.some(x=>x.status==='WRONG-PARENT')}finally{probe.remove()}return {aggregate:typeof f.issues==='number'&&typeof f.pending==='number'&&typeof o.report.issues==='number'&&!Array.isArray(g.issues),caught,hasPrivateKeys:JSON.stringify({f,o,g}).includes('fixture/image')||JSON.stringify({f,o,g}).includes('40000000-0000-4000-8000')}});
 assert(privacy.aggregate&&privacy.caught&&!privacy.hasPrivateKeys,JSON.stringify(privacy));console.log('GEO-MOBILE-01 RULE-AUDIT-01 live inventory '+engine.name(),JSON.stringify(matrix));
 console.log('CACHE/NOTIFY '+engine.name()+' synthetic prewarm/open/reopen',JSON.stringify({coldDownloads:warm.downloads,coldBytes:warm.bytes,openExtra:opened.downloads-warm.downloads,reopenExtra:reopened.downloads-opened.downloads,reopenExtraBytes:reopened.bytes-opened.bytes,readAck:true}));
 }finally{await browser.close()}}})().catch(e=>{console.error(e);process.exitCode=1});
