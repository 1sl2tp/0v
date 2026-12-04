// Isolated exact release HTML. No real accounts, requests, or writes.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8'),acceptedHtml=fs.readFileSync('release-v13.318.html','utf8');
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu';
const sdk='('+function(c){
 const {admin,room}=c;const callbacks=[];
 window.fixtureSubscriptions=()=>callbacks.length;
 window.fixtureWake=()=>{callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));return callbacks.length};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin},access_token:'fixture-only'}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__instantSpan('rpc:'+n+(a?.p_kind?':'+a.p_kind:''),()=>window.__fixtureRPC(n,a)),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return window.__instantSpan('storage.info',()=>window.__fixtureInfo(key))},async download(key){try{const bytes=await window.__instantSpan('storage.download',()=>window.__fixtureDownload(key));return {data:new Blob([new Uint8Array(bytes)],{type:key==='fixture/report.csv'?'text/csv':'image/png'})}}catch{return {error:{message:'fixture download failed'}}}}}}}})};
 const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  const owner=u.pathname.match(/^\/functions\/v1\/v21-media-owner-e6\/(prepare|finish)$/),upload=u.pathname.match(/^\/storage\/v1\/object\/v21-media\/(.+)$/);
  if(!owner&&!upload)return original(input,init);
  if(init?.headers?.Authorization!=='Bearer fixture-only'||init.method!=='POST')throw Error('fixture auth');
  const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body)):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert']});
  return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
 };
}.toString()+')('+JSON.stringify({admin,room})+');';


// E2b2: disposable same-origin browser context; run the exact existing owner, not a reimplementation.
async function indexedPressure(engine,browser){
 const ctx=await browser.newContext();const p=await ctx.newPage(),q=await ctx.newPage();
 const begin=html.indexOf(" const durableImageCache=(()=>{"),end=html.indexOf(" const auditBlobCache=(()=>{",begin);
 const tail="return {activate,purge,get,batch,roomBatch,diagnose,enqueuePackage,readPackage,prefetchPackageRecord,readRoomPackage:roomPackage.readAll}";
 assert(begin>=0&&end>begin&&html.slice(begin,end).split(tail).length===2);
 const owner=html.slice(begin,end).replace(tail,"return {activate,purge,transaction,write,read,writePackage,readPackage,stamp:()=>generation}");
 const source="(()=>{const scope={accountId:'fixture-owner',approved:true},root={dataset:{}},cacheMetrics={},packageEnabled=true,roomPackageEnabled=false,packageReadyOwner=scope,rows=[],liveDirectoryRequest=1,liveCachePrefix='fixture-snapshot:';let payload='old';const captureCachePackage=()=>({schema:1,owner:scope.accountId,directory:[],snapshots:[payload]});"+owner+"window.__e2={scope,cacheMetrics,owner:durableImageCache,payload:v=>payload=v};})();";
 new Function(source);
 const fixture='https://cache-e2b2.invalid/';
 try{
  await ctx.route('**/*',r=>r.request().url()===fixture?r.fulfill({contentType:'text/html',body:'<!doctype html><title>isolated cache fixture</title>'}):r.abort());
  await p.goto(fixture);await q.goto(fixture);
  await p.addScriptTag({content:source});
  const v1=await p.evaluate(async()=>{const {scope,owner}=window.__e2;await owner.write('old',scope,'r1',new Blob(['old'],{type:'image/png'}));return owner.transaction('readonly',(s,set)=>{const r=s.count();r.onsuccess=()=>set({version:s.transaction.db.version,count:r.result})})});
  assert.deepEqual(v1,{version:1,count:1});
  const rollbackV1=await q.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('0v-image-cache-v1',1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,t=db.transaction('images'),c=t.objectStore('images').count();t.oncomplete=()=>{db.close();resolve(c.result)}}}));
  assert.equal(rollbackV1,1);
  await q.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('0v-image-cache-v1',2);r.onerror=()=>reject(r.error);r.onupgradeneeded=()=>r.transaction.objectStore('images').createIndex('cache-eviction-v2',['expires','at','size']);r.onsuccess=()=>{r.result.close();resolve()}}));
  const compatible=await p.evaluate(async()=>{const {scope,owner}=window.__e2,b=await owner.read('old',scope,'r1');return {text:await b?.text(),version:await owner.transaction('readonly',(s,set)=>set(s.transaction.db.version))}});
  assert.deepEqual(compatible,{text:'old',version:2});
  // Actual encrypted writes, 4 x 8 MiB plus AEAD overhead exceed the same 32 MiB cap.
  const byteCap=await p.evaluate(async()=>{const {scope,owner,cacheMetrics}=window.__e2;await owner.purge();const payload=new Blob([new Uint8Array(8*1024*1024)],{type:'image/png'});for(let i=0;i<4;i++)await owner.write('large-'+i,scope,'r1',payload);
   return owner.transaction('readonly',(s,set)=>{const r=s.index('cache-eviction-v2').openKeyCursor();const a=[];r.onsuccess=()=>{const c=r.result;if(c){a.push({id:c.primaryKey,size:c.key[2]});c.continue()}else set({count:a.length,bytes:a.reduce((n,x)=>n+x.size,0),oldest:a.some(x=>x.id.includes('large-0')),writes:cacheMetrics.durableWrites,fullScans:cacheMetrics.evictionFullScans||0})}})});
  assert.equal(byteCap.count,3);assert.equal(byteCap.bytes,3*(8*1024*1024+16));assert.equal(byteCap.oldest,false);assert.equal(byteCap.writes,5);
  // Missing index key and expired record force conservative full scan; bound count independently.
  const entries=await p.evaluate(async()=>{const {scope,owner,cacheMetrics}=window.__e2;await owner.purge();const now=Date.now(),base=cacheMetrics.evictionFullScans||0;await owner.transaction('readwrite',s=>{for(let i=0;i<256;i++)s.put({id:'fixture-'+String(i).padStart(3,'0'),at:now-1000+i,expires:now+60000,size:16,data:new ArrayBuffer(16)});s.put({id:'expired',at:now-2000,expires:now-1,size:16,data:new ArrayBuffer(16)});s.put({id:'missing-index',at:now-2000,expires:now+60000,data:new ArrayBuffer(16)})});await owner.write('count-new',scope,'r1',new Blob(['new'],{type:'image/png'}));
   return owner.transaction('readonly',(s,set)=>{const r=s.getAllKeys();r.onsuccess=()=>set({count:r.result.length,oldest:r.result.includes('fixture-000'),expired:r.result.includes('expired'),malformed:r.result.includes('missing-index'),fallback:(cacheMetrics.evictionFullScans||0)-base})})});
  assert.deepEqual(entries,{count:256,oldest:false,expired:false,malformed:false,fallback:1});
  // Actual package owner + injected transaction abort after the put succeeds (not an OS quota benchmark).
  const aborted=await p.evaluate(async()=>{const {scope,owner,cacheMetrics,payload}=window.__e2;await owner.purge();await owner.writePackage(scope,owner.stamp());const before=await owner.readPackage(scope);payload('new');const orig=IDBObjectStore.prototype.put;let injected=0;IDBObjectStore.prototype.put=function(...a){const req=orig.apply(this,a);if(a[0]?.mime==='application/x-0v-cache-package')req.addEventListener('success',()=>{injected++;this.transaction.abort()},{once:true});return req};try{await owner.writePackage(scope,owner.stamp())}finally{IDBObjectStore.prototype.put=orig}const after=await owner.readPackage(scope);return {before:before?.snapshots[0],after:after?.snapshots[0],injected,writes:cacheMetrics.packageWrites,errors:cacheMetrics.packageErrors}});
  assert.deepEqual(aborted,{before:'old',after:'old',injected:1,writes:1,errors:1});
  // Two actual connections serialize readwrite transactions; second page uses same owner but separate session.
  await q.addScriptTag({content:source});
  const concurrent=await Promise.all([p.evaluate(async()=>{const {scope,owner}=window.__e2;await owner.write('tab-a',scope,'r1',new Blob(['a'],{type:'image/png'}))}),q.evaluate(async()=>{const {scope,owner}=window.__e2;await owner.write('tab-b',scope,'r1',new Blob(['b'],{type:'image/png'}))})]);
  const both=await p.evaluate(()=>window.__e2.owner.transaction('readonly',(s,set)=>{const r=s.getAllKeys();r.onsuccess=()=>set(r.result.filter(x=>x.includes('tab-a')||x.includes('tab-b')).length)}));assert.equal(both,2);
  // Revoke during a key-cursor scan before the write callback; same-tab generation must fence it.
  const revoke=await p.evaluate(async()=>{const {scope,owner,cacheMetrics}=window.__e2;const base=cacheMetrics.durableWrites,orig=IDBIndex.prototype.openKeyCursor;let purgeFlight=null;IDBIndex.prototype.openKeyCursor=function(...a){const r=orig.apply(this,a);r.addEventListener('success',()=>{if(!purgeFlight)purgeFlight=owner.purge()},{once:true});return r};try{await owner.write('revoked-write',scope,'r1',new Blob(['x'],{type:'image/png'}));await purgeFlight}finally{IDBIndex.prototype.openKeyCursor=orig}const count=await owner.transaction('readonly',(s,set)=>{const r=s.count();r.onsuccess=()=>set(r.result)});return {triggered:!!purgeFlight,count,writes:cacheMetrics.durableWrites-base,key:sessionStorage.getItem('0v.image.session.v1')!==null}});
  assert.deepEqual(revoke,{triggered:true,count:0,writes:0,key:false});
  console.log('CACHE-INSTANT-ROOT-01 E2b2 '+engine.name()+' '+JSON.stringify({v1,rollbackV1,compatible,byteCap,entries,aborted,both,revoke,limits:'injected abort, not actual OS quota; separate session keys; no cross-tab revoke claim'}));
 }finally{await ctx.close()}
}

// E2c E1 candidate injected into exact owner only in isolated fixture.
function roomCandidate(){
 const rm='application/x-0v-cache-room-v2',mm='application/x-0v-cache-manifest-v2',enc=new TextEncoder(),dec=new TextDecoder();
 const mid=o=>JSON.stringify([o.accountId,null,'manifest-v2']),rid=(o,r)=>JSON.stringify([o.accountId,r,'room-v2']);
 const get=id=>transaction('readonly',(s,set)=>{const q=s.get(id);q.onsuccess=()=>set(q.result)});
 const key=o=>crypto.subtle.importKey('raw',new Uint8Array(session(o).key),'AES-GCM',false,['encrypt','decrypt']);
 const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(x)))),v=>v.toString(16).padStart(2,'0')).join('');
 const aad=r=>enc.encode(JSON.stringify([r.id,r.rev,r.mime,r.expires]));
 async function seal(k,id,mime,v,expires){const r={id,mime,expires,rev:crypto.randomUUID(),iv:crypto.getRandomValues(new Uint8Array(12))};r.data=await crypto.subtle.encrypt({name:'AES-GCM',iv:r.iv,additionalData:aad(r)},k,enc.encode(JSON.stringify(v)));r.size=r.data.byteLength;return r}
 async function unseal(k,r,id,mime,rev){if(!r||r.id!==id||r.mime!==mime||(rev&&r.rev!==rev)||r.expires<=Date.now()||!Number.isFinite(r.expires)||!Number.isSafeInteger(r.size)||r.size<=16||r.size>packageLimit||!(r.data instanceof ArrayBuffer)||r.data.byteLength!==r.size)throw Error('record');return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv,additionalData:aad(r)},k,r.data)))}
 const match=(r,d)=>r.conversationId===d.room&&r.id===d.contact&&(r.latestAt||0)===d.latestAt;
 async function manifest(o,k){const raw=await get(mid(o));if(!raw)return {raw:null,rooms:[]};const v=await unseal(k,raw,mid(o),mm);if(v?.schema!==2||v.owner!==o.accountId||!Array.isArray(v.rooms)||v.rooms.length>12||new Set(v.rooms.map(d=>d?.room)).size!==v.rooms.length||v.rooms.some(d=>!d||typeof d.room!=='string'||typeof d.contact!=='string'||typeof d.rev!=='string'||typeof d.hash!=='string'||!Number.isSafeInteger(d.size)||d.size<=16||!Number.isFinite(d.expires)))throw Error('manifest');return {raw,rooms:v.rooms}}
 async function verifyRoom(o,k,d,r){if(r?.size!==d.size||r?.expires!==d.expires)throw Error('metadata');const v=await unseal(k,r,rid(o,d.room),rm,d.rev);if(v?.schema!==2||v.owner!==o.accountId||v.room!==d.room||v.contact!==d.contact||v.latestAt!==d.latestAt||v.snapshot?.room!==d.room||await hash(v.snapshot)!==d.hash)throw Error('room');return v.snapshot}
 async function read(o,room){const stamp=generation,valid=()=>packageAllowed(o,stamp)&&rows.some(r=>r.conversationId===room);if(!valid())return null;try{const k=await key(o),m=await manifest(o,k),d=m.rooms.find(x=>x.room===room);if(!d||!rows.some(r=>match(r,d)))return null;const pair=await transaction('readonly',(s,set)=>{const a=s.get(mid(o)),b=s.get(rid(o,room));b.onsuccess=()=>set([a.result,b.result])});if(pair[0]?.rev!==m.raw.rev)return null;const v=await verifyRoom(o,k,d,pair[1]);return valid()&&rows.some(r=>match(r,d))?v:null}catch{return null}}
 async function writeRooms(o,hold=async()=>{}){
  const stamp=generation,dir=rows,version=liveDirectoryRequest;if(!packageAllowed(o,stamp))return {ok:false,reason:'scope'};
  const payload=captureCachePackage(o),frozen=JSON.stringify(payload),valid=()=>packageAllowed(o,stamp)&&rows===dir&&liveDirectoryRequest===version&&JSON.stringify(captureCachePackage(o))===frozen;
  try{
   if(payload.owner!==o.accountId||payload.snapshots.length>12||new Set(payload.snapshots.map(s=>s.room)).size!==payload.snapshots.length)return {ok:false,reason:'payload'};
   const k=await key(o),old=await manifest(o,k),next=[],changed=[],expires=Date.now()+ttl;
   for(const snap of payload.snapshots){const row=dir.find(r=>r.conversationId===snap.room);if(!row)return {ok:false,reason:'directory'};const h=await hash(snap),d=old.rooms.find(x=>x.room===snap.room);if(d&&match(row,d)&&d.hash===h&&d.expires>Date.now()){await verifyRoom(o,k,d,await get(rid(o,d.room)));next.push(d);continue}const v={schema:2,owner:o.accountId,room:snap.room,contact:row.id,latestAt:row.latestAt||0,snapshot:snap},r=await seal(k,rid(o,snap.room),rm,v,expires);changed.push(r);next.push({room:v.room,contact:v.contact,latestAt:v.latestAt,hash:h,rev:r.rev,size:r.size,expires:r.expires})}
   const m=await seal(k,mid(o),mm,{schema:2,owner:o.accountId,rooms:next},expires),groupBytes=m.size+next.reduce((n,d)=>n+d.size,0);
   if(groupBytes>packageLimit||!valid())return {ok:false,reason:'cap-or-stale'};await hold();if(!valid())return {ok:false,reason:'stale'};
   const result=await transaction('readwrite',(s,set)=>{const q=s.get(mid(o));q.onsuccess=()=>{if(!valid()||(q.result?.rev??null)!==(old.raw?.rev??null)){set({ok:false,reason:'cas'});return}
    scanMetadata(s,items=>{if(!valid()){set({ok:false,reason:'scope'});return}const now=Date.now(),usable=x=>Number.isFinite(x.expires)&&x.expires>now&&Number.isSafeInteger(x.size)&&x.size>0&&Number.isFinite(x.at),legacy=items.find(x=>x.id===packageId(o)&&usable(x));if(groupBytes+(legacy?.size||0)>packageLimit){set({ok:false,reason:'package-cap'});return}
     const ids=x=>{try{return JSON.parse(x.id)}catch{return []}},group=x=>{const a=ids(x);return Array.isArray(a)&&a.length===3&&a[0]===o.accountId&&['room-v2','manifest-v2'].includes(a[2])};
     const keep=items.filter(x=>usable(x)&&!group(x)),remove=new Set(items.filter(x=>!keep.includes(x)).map(x=>x.id)),unchanged=next.filter(d=>!changed.some(r=>r.id===rid(o,d.room)));
     for(const d of unchanged){const id=rid(o,d.room),x=items.find(x=>x.id===id);if(!x||!usable(x)||x.size!==d.size||x.expires!==d.expires){set({ok:false,reason:'reuse-missing'});return}remove.delete(id)}
     let bytes=keep.reduce((n,x)=>n+x.size,0)+groupBytes,count=keep.length+next.length+1;
     const images=keep.filter(x=>{const a=ids(x);return Array.isArray(a)&&a.length===2&&a[0]===o.accountId}).sort((a,b)=>a.at-b.at||indexedDB.cmp(a.id,b.id));while((bytes>limit||count>maxEntries)&&images.length){const x=images.shift();remove.add(x.id);bytes-=x.size;count--}
     if(bytes>limit||count>maxEntries){set({ok:false,reason:'global-cap'});return}let remaining=unchanged.length,failed=false;
     const apply=()=>{if(failed||!valid()){set({ok:false,reason:'reuse-cas'});return}for(const id of remove)s.delete(id);for(const r of [...changed,m])s.put({...r,at:now});set({ok:true,roomPuts:changed.length,manifestPuts:1,bytes:changed.reduce((n,r)=>n+r.size,m.size),groupBytes,totalBytes:bytes,count})};
     if(!remaining)apply();else for(const d of unchanged){const z=s.get(rid(o,d.room));z.onsuccess=()=>{if(z.result?.rev!==d.rev||z.result?.size!==d.size||z.result?.expires!==d.expires)failed=true;if(--remaining===0)apply()}}
    })
   }});return valid()?result:{ok:false,reason:'revoked-after-commit'};
  }catch{return {ok:false,reason:'abort-or-invalid'}}
 }
 return {read,writeRooms,rid,mid};
}
async function indexedRooms(engine,browser){
 const ctx=await browser.newContext(),p=await ctx.newPage(),q=await ctx.newPage();
 const begin=acceptedHtml.indexOf(" const durableImageCache=(()=>{"),end=acceptedHtml.indexOf(" const auditBlobCache=(()=>{",begin),tail="return {activate,purge,get,batch,roomBatch,diagnose,enqueuePackage,readPackage,prefetchPackageRecord}";
 assert(begin>=0&&end>begin&&acceptedHtml.slice(begin,end).split(tail).length===2);
 const base=acceptedHtml.slice(begin,end),exports="return {transaction,writePackage,readPackage,purge,stamp:()=>generation";
 const wrap=owner=>"(()=>{let scope={accountId:'fixture-owner',approved:true},packageReadyOwner=scope,rows=[{id:'ca',conversationId:'a',latestAt:1},{id:'cb',conversationId:'b',latestAt:1}],liveDirectoryRequest=1;const root={dataset:{}},cacheMetrics={},packageEnabled=true,liveCachePrefix='fixture-snapshot:';let snapshots=[{room:'a',text:'a'.repeat(1024)},{room:'b',text:'b'.repeat(24000)}];const captureCachePackage=o=>({schema:1,owner:o.accountId,directory:rows.map(r=>({id:r.id,room:r.conversationId,latestAt:r.latestAt})),snapshots:snapshots.filter(s=>rows.some(r=>r.conversationId===s.room))});"+owner+"window.__e2c={owner:durableImageCache,scope,change:(room,text)=>{snapshots=snapshots.map(s=>s.room===room?{room,text}:s)},drop:room=>{rows=rows.filter(r=>r.conversationId!==room);liveDirectoryRequest++},stale:room=>{rows=rows.map(r=>r.conversationId===room?{...r,latestAt:r.latestAt+1}:r);liveDirectoryRequest++},switchScope:()=>{scope={accountId:'other',approved:true};packageReadyOwner=scope}};})();";
 const source=wrap(base.replace(tail,"const e2c=("+roomCandidate.toString()+")();"+exports+",e2c}")),legacySource=wrap(base.replace(tail,exports+"}"));new Function(source);new Function(legacySource);
 const fixture='https://cache-e2c.invalid/';let requests=0;
 try{
  await ctx.route('**/*',r=>{if(r.request().url()===fixture){requests++;return r.fulfill({contentType:'text/html',body:'<!doctype html><title>isolated room cache</title>'})}return r.abort()});
  await p.goto(fixture);await q.goto(fixture);await p.addScriptTag({content:source});
  const initial=await p.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c;await o.writePackage(s,o.stamp());const old=await o.transaction('readonly',(st,set)=>{const r=st.get(JSON.stringify([s.accountId,null,'package-v1']));r.onsuccess=()=>set(r.result.size)});return {old,first:await o.e2c.writeRooms(s),version:await o.transaction('readonly',(st,set)=>set(st.transaction.db.version))}});
  assert(initial.version===1&&initial.first.ok&&initial.first.roomPuts===2&&initial.first.manifestPuts===1);
  const incremental=await p.evaluate(async()=>{const {owner:o,scope:s,change}=window.__e2c,get=()=>o.transaction('readonly',(st,set)=>{const r=st.get(o.e2c.rid(s,'b'));r.onsuccess=()=>set(r.result)}),before=await get();change('a','A'.repeat(1024));const result=await o.e2c.writeRooms(s),after=await get();return {result,same:before.rev===after.rev&&before.at===after.at&&before.size===after.size&&new Uint8Array(before.data).every((v,i)=>v===new Uint8Array(after.data)[i]),a:(await o.e2c.read(s,'a'))?.text[0],b:(await o.e2c.read(s,'b'))?.text[0]}});
  assert(incremental.result.ok&&incremental.result.roomPuts===1&&incremental.result.manifestPuts===1&&incremental.result.bytes<initial.old&&incremental.same);assert.equal(incremental.a,'A');assert.equal(incremental.b,'b');
  await p.reload();await p.addScriptTag({content:source});const restored=await p.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c;return [(await o.e2c.read(s,'a'))?.text[0],(await o.e2c.read(s,'b'))?.text[0]]});assert.deepEqual(restored,['A','b']);
  // Clone synthetic test key solely for same-key CAS and compatible rollback; never production keys.
  await p.evaluate(()=>{window.__fixtureKey=sessionStorage.getItem('0v.image.session.v1')});
  const fixtureKey=await p.evaluate(()=>window.__fixtureKey);assert(fixtureKey);
  await q.evaluate(v=>sessionStorage.setItem('0v.image.session.v1',v),fixtureKey);await q.addScriptTag({content:legacySource});
  const rollback=await q.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c;return {version:await o.transaction('readonly',(st,set)=>set(st.transaction.db.version)),rooms:(await o.readPackage(s))?.snapshots.map(x=>x.text[0])}});assert.deepEqual(rollback,{version:1,rooms:['a','b']});await q.reload();await q.addScriptTag({content:source});
  const abort=await p.evaluate(async()=>{const {owner:o,scope:s,change}=window.__e2c;change('a','X'.repeat(1024));const orig=IDBObjectStore.prototype.put;let injected=0;IDBObjectStore.prototype.put=function(...a){const r=orig.apply(this,a);if(a[0]?.mime==='application/x-0v-cache-room-v2')r.addEventListener('success',()=>{if(!injected++){this.transaction.abort()}},{once:true});return r};let result;try{result=await o.e2c.writeRooms(s)}finally{IDBObjectStore.prototype.put=orig}return {result,injected,a:(await o.e2c.read(s,'a'))?.text[0],b:(await o.e2c.read(s,'b'))?.text[0]}});assert(!abort.result.ok&&abort.injected===1&&abort.a==='A'&&abort.b==='b');
  const corrupt=await p.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c,id=o.e2c.rid(s,'a'),get=id=>o.transaction('readonly',(st,set)=>{const r=st.get(id);r.onsuccess=()=>set(r.result)}),raw=await get(id),put=r=>o.transaction('readwrite',st=>st.put(r)),check=async()=>await o.e2c.read(s,'a')===null;const bad=structuredClone(raw);new Uint8Array(bad.data)[0]^=1;await put(bad);const bit=await check();await put({...raw,expires:Date.now()-1});const expiry=await check();await put({...await get(o.e2c.rid(s,'b')),id});const wrong=await check();await o.transaction('readwrite',st=>st.delete(id));const missing=await check();await put(raw);const repaired=(await o.e2c.read(s,'a'))?.text[0]==='A';const mid=o.e2c.mid(s),m=await get(mid),badM=structuredClone(m);new Uint8Array(badM.data)[0]^=1;await put(badM);const manifest=await check();await put(m);return {bit,expiry,wrong,missing,repaired,manifest}});assert.deepEqual(corrupt,{bit:true,expiry:true,wrong:true,missing:true,repaired:true,manifest:true});
  const cap=await p.evaluate(async()=>{const {owner:o,scope:s,change}=window.__e2c;change('a','z'.repeat(2*1024*1024));return {result:await o.e2c.writeRooms(s),a:(await o.e2c.read(s,'a'))?.text[0]}});assert(!cap.result.ok&&cap.a==='A');
  await p.evaluate(()=>{window.__e2c.change('a','P'.repeat(1024));window.__prepared=false});const held=p.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c;return o.e2c.writeRooms(s,()=>new Promise(resolve=>{window.__release=resolve;window.__prepared=true}))});await p.waitForFunction(()=>window.__prepared===true);
  const winner=await q.evaluate(async()=>{const {owner:o,scope:s,change}=window.__e2c;change('a','Q'.repeat(1024));return o.e2c.writeRooms(s)});await p.evaluate(()=>window.__release());const loser=await held;assert(winner.ok&&!loser.ok&&loser.reason==='cas');assert.equal(await p.evaluate(async()=>{const {owner:o,scope:s}=window.__e2c;return (await o.e2c.read(s,'a'))?.text[0]}),'Q');
  const pressure=await p.evaluate(async()=>{const {owner:o,scope:s,change}=window.__e2c,now=Date.now();await o.transaction('readwrite',st=>{for(let i=0;i<253;i++)st.put({id:JSON.stringify([s.accountId,'pressure-'+String(i).padStart(3,'0')]),at:now-10000+i,expires:now+60000,size:16,data:new ArrayBuffer(16)})});change('a','R'.repeat(1024));const result=await o.e2c.writeRooms(s),count=await o.transaction('readonly',(st,set)=>{const r=st.count();r.onsuccess=()=>set(r.result)});return {result,count}});assert(pressure.result.ok&&pressure.count===256);
  const directory=await q.evaluate(async()=>{const {owner:o,scope:s,stale,drop}=window.__e2c;stale('a');const staleRead=await o.e2c.read(s,'a')===null;drop('b');return {stale:staleRead,removed:await o.e2c.read(s,'b')===null}});assert.deepEqual(directory,{stale:true,removed:true});
  const revoked=await p.evaluate(async()=>{const {owner:o,scope:s,change,switchScope}=window.__e2c;change('a','Z'.repeat(1024));let triggered=false,flight=null;const orig=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=function(...a){const r=orig.apply(this,a);r.addEventListener('success',()=>{if(!triggered){triggered=true;flight=o.purge();switchScope()}},{once:true});return r};let result;try{result=await o.e2c.writeRooms(s);await flight}finally{IDBObjectStore.prototype.getAll=orig}const count=await o.transaction('readonly',(st,set)=>{const r=st.count();r.onsuccess=()=>set(r.result)});return {result,triggered,count,key:sessionStorage.getItem('0v.image.session.v1')!==null,read:await o.e2c.read(s,'a')}});assert(revoked.triggered&&!revoked.result.ok&&revoked.count===0&&!revoked.key&&revoked.read===null);
  console.log('CACHE-INSTANT-ROOT-01 E2c E1 '+engine.name()+' '+JSON.stringify({initial,incremental,restored,rollback,abort,corrupt,cap,winner,loser,pressure,directory,revoked,requests,limits:'isolated owner injection; synthetic scope; F5 record read not live DOM; injected abort not OS quota; same-key CAS not cross-tab revoke; no runtime activation'}));
 }finally{await ctx.close()}
}

 // E2c E2c: extract current integrated owner unchanged except fixture-only exports.
 // Real encrypted writes/transactions; no production credentials, schema upgrade or OS quota claim.
 async function indexedIntegratedRooms(engine,browser){
  const ctx=await browser.newContext(),p=await ctx.newPage(),q=await ctx.newPage();
  const begin=" const durableImageCache=(()=>{",end=" const auditBlobCache=(()=>{";
  const currentTail="return {activate,purge,get,batch,roomBatch,diagnose,enqueuePackage,readPackage,prefetchPackageRecord,readRoomPackage:roomPackage.readAll}";
  const legacyTail="return {activate,purge,get,batch,roomBatch,diagnose,enqueuePackage,readPackage,prefetchPackageRecord}";
  const extract=(h,tail,ex)=>{const a=h.indexOf(begin),b=h.indexOf(end,a),src=h.slice(a,b);assert(a>=0&&b>a&&src.split(tail).length===2);return src.replace(tail,ex)};
  const wrap=src=>"(()=>{let scope={accountId:'fixture-integrated',approved:true},packageReadyOwner=scope,rows=[{id:'ca',conversationId:'a',latestAt:1},{id:'cb',conversationId:'b',latestAt:1}],liveDirectoryRequest=1,roomPackageEnabled=false;const root={dataset:{}},cacheMetrics={},packageEnabled=true,liveCachePrefix='fixture-snapshot:';let snapshots=[{room:'a',text:'a'.repeat(1024)},{room:'b',text:'b'.repeat(24000)}];const captureCachePackage=o=>({schema:1,owner:o.accountId,directory:rows.map(r=>({id:r.id,room:r.conversationId,latestAt:r.latestAt})),snapshots:snapshots.filter(s=>rows.some(r=>r.conversationId===s.room))});"+src+"window.__actual={owner:durableImageCache,scope,cacheMetrics,mode:v=>roomPackageEnabled=v,change:(room,text)=>{snapshots=snapshots.map(s=>s.room===room?{room,text}:s)},switchScope:()=>{scope={accountId:'other',approved:true};packageReadyOwner=scope}};})();";
  const exports="return {transaction,write,read,writePackage,readPackage,purge,stamp:()=>generation";
  const source=wrap(extract(html,currentTail,exports+",roomPackage}")),rollbackSource=wrap(extract(acceptedHtml,legacyTail,exports+"}"));new Function(source);new Function(rollbackSource);
  const fixture='https://cache-integrated-e2c.invalid/';
  try{
   await ctx.route('**/*',r=>r.request().url()===fixture?r.fulfill({contentType:'text/html',body:'<!doctype html><title>integrated room owner</title>'}):r.abort());
   await p.goto(fixture);await q.goto(fixture);await p.addScriptTag({content:source});
   const first=await p.evaluate(async()=>{const {owner:o,scope:s,mode,change,cacheMetrics:m}=window.__actual;await o.writePackage(s,o.stamp());mode(true);change('a','A'.repeat(1024));await o.writePackage(s,o.stamp());const pack=await o.roomPackage.readAll(s);return {rooms:pack?.snapshots.map(x=>x.text[0]),writes:m.roomPackageWrites,puts:m.roomPackageRoomPuts,bytes:m.roomPackageBytes,version:await o.transaction('readonly',(st,set)=>set(st.transaction.db.version))}});
   assert(first.version===1&&first.writes===1&&first.puts===2&&first.bytes>0);assert.deepEqual(first.rooms,['A','b']);
   const key=await p.evaluate(()=>sessionStorage.getItem('0v.image.session.v1'));assert(key);await q.evaluate(k=>sessionStorage.setItem('0v.image.session.v1',k),key);await q.addScriptTag({content:rollbackSource});
   const rollback=await q.evaluate(async()=>{const {owner:o,scope:s}=window.__actual;return {rooms:(await o.readPackage(s))?.snapshots.map(x=>x.text[0]),version:await o.transaction('readonly',(st,set)=>set(st.transaction.db.version))}});assert.deepEqual(rollback,{rooms:['a','b'],version:1});
   // Ordinary image writer must evict the entire manifest group under real encrypted byte pressure.
   const pressure=await p.evaluate(async()=>{const {owner:o,scope:s}=window.__actual;const b=new Blob([new Uint8Array(8*1024*1024)],{type:'image/png'});for(let i=0;i<4;i++)await o.write('large-'+i,s,'r1',b);const records=await o.transaction('readonly',(st,set)=>{const r=st.getAll();r.onsuccess=()=>set(r.result.map(x=>({parts:JSON.parse(x.id).length,size:x.size})))});const after=await o.roomPackage.readAll(s);return {count:records.length,bytes:records.reduce((n,r)=>n+r.size,0),group:records.filter(r=>r.parts===3).length,restored:after?.snapshots.length??0}});
   assert.deepEqual(pressure,{count:3,bytes:3*(8*1024*1024+16),group:0,restored:0});
   const repaired=await p.evaluate(async()=>{const {owner:o,scope:s,change}=window.__actual;change('a','R'.repeat(1024));await o.writePackage(s,o.stamp());const pack=await o.roomPackage.readAll(s);return {rooms:pack?.snapshots.map(x=>x.text[0]),group:await o.transaction('readonly',(st,set)=>{const r=st.getAllKeys();r.onsuccess=()=>set(r.result.filter(k=>JSON.parse(k).length===3).length)})}});assert.deepEqual(repaired,{rooms:['R','b'],group:3});
   const aborted=await p.evaluate(async()=>{const {owner:o,scope:s,change,cacheMetrics:m}=window.__actual;change('a','X'.repeat(1024));const before=m.packageErrors||0,orig=IDBObjectStore.prototype.put;let injected=0;IDBObjectStore.prototype.put=function(...a){const r=orig.apply(this,a);if(a[0]?.mime==='application/x-0v-cache-room-v2')r.addEventListener('success',()=>{if(!injected++){this.transaction.abort()}},{once:true});return r};try{await o.writePackage(s,o.stamp())}finally{IDBObjectStore.prototype.put=orig}return {injected,errors:(m.packageErrors||0)-before,rooms:(await o.roomPackage.readAll(s))?.snapshots.map(x=>x.text[0])}});assert.deepEqual(aborted,{injected:1,errors:1,rooms:['R','b']});
   const expiry=await p.evaluate(async()=>{const {owner:o,scope:s}=window.__actual,id=o.roomPackage.rid(s,'a');await o.transaction('readwrite',st=>{const r=st.get(id);r.onsuccess=()=>st.put({...r.result,expires:Date.now()-1})});const miss=(await o.roomPackage.readAll(s))?.snapshots.length===0;await o.write('small',s,'r1',new Blob(['small'],{type:'image/png'}));const group=await o.transaction('readonly',(st,set)=>{const r=st.getAllKeys();r.onsuccess=()=>set(r.result.filter(k=>JSON.parse(k).length===3).length)});await o.writePackage(s,o.stamp());return {miss,group,rooms:(await o.roomPackage.readAll(s))?.snapshots.map(x=>x.text[0])}});assert.deepEqual(expiry,{miss:true,group:0,rooms:['X','b']});
   const revoked=await p.evaluate(async()=>{const {owner:o,scope:s,change,switchScope}=window.__actual;change('a','Z'.repeat(1024));let triggered=false,flight=null;const orig=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=function(...a){const r=orig.apply(this,a);r.addEventListener('success',()=>{if(!triggered){triggered=true;flight=o.purge();switchScope()}},{once:true});return r};try{await o.writePackage(s,o.stamp());await flight}finally{IDBObjectStore.prototype.getAll=orig}return {triggered,count:await o.transaction('readonly',(st,set)=>{const r=st.count();r.onsuccess=()=>set(r.result)}),key:sessionStorage.getItem('0v.image.session.v1')!==null,rooms:(await o.roomPackage.readAll(s))?.snapshots.length??0}});assert.deepEqual(revoked,{triggered:true,count:0,key:false,rooms:0});
   console.log('CACHE-INSTANT-ROOT-01 E2c integrated owner '+engine.name()+' '+JSON.stringify({first,rollback,pressure,repaired,aborted,expiry,revoked,limits:'isolated actual owner, injected abort, no OS quota or native claim'}));
  }finally{await ctx.close()}
 }

const id=i=>'60000000-0000-4000-8000-'+String(i).padStart(12,'0');
const dims=[[80,160],[180,90],[100,100],[90,160]];
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});let unblockRestore=()=>{};
 try{
  const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();
  const bytes=new Map(),assets=dims.map(([w,h],i)=>({id:id(i+1),message_id:message,conversation_id:room,owner_account_id:contact,kind:'image',mime_type:'image/png',storage_key:'fixture/photo-'+i+'.png',width_px:i===3?null:w,height_px:i===3?null:h,sort_index:i,deleted_at:null}));
  const state={downloads:0,bytes:0,batch:0,info:0,hold:false,release:null,attempts:new Map(),failOnce:assets[0].storage_key,failed:0};
  const msgs=[{id:seed,conversation_id:room,sender_account_id:contact,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},{id:message,conversation_id:room,sender_account_id:contact,body:'',created_at:'2026-11-27T00:01:00Z'}];
  const offContact='00000000-0000-4000-8000-000000000003',offRoom='30000000-0000-4000-8000-000000000002',offMsg='50000000-0000-4000-8000-000000000098',offKey='fixture/offscreen-order.png',offName='Khách prewarm mẫu';
  const off={enabled:false,at:null,assets:[],emptyReads:0,attachedReads:0,sequence:[]};
  const rpcTrace=[];const trace=(kind,detail={})=>{rpcTrace.push({at:Date.now(),kind,...detail});if(rpcTrace.length>64)rpcTrace.shift()};
  const rpc=async(n,a)=>{
   trace('rpc',{name:n,kindArg:a?.p_kind||null,seedBody:n==='v0_admin_read'&&a?.p_kind==='thread'?msgs[0].body:null});
   if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
   if(n==='v0_admin_read'){
    if(a.p_kind==='session')return {data:{account_id:admin,role:'admin'}};
    if(a.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:contact,display_name:name,conversation_id:room,contact_group:'other',preview_text:'Ảnh',latest_at:msgs.at(-1).created_at},...(off.enabled?[{id:offContact,display_name:offName,conversation_id:offRoom,contact_group:'other',preview_text:'Ảnh',latest_at:off.at}]:[])]}};
    if(a.p_kind==='thread')return {data:{account_id:admin,messages:a.p_conversation_id===offRoom?[{id:offMsg,conversation_id:offRoom,sender_account_id:admin,body:'',created_at:off.at}]:msgs}};
   }
   if(n==='v0_admin_media'){if(a.p_conversation_id===offRoom){const snapshot=off.assets.slice();if(snapshot.length)off.attachedReads++;else off.emptyReads++;off.sequence.push({phase:snapshot.length?'attached':'empty',at:Date.now()});return {data:{account_id:admin,assets:snapshot}}}if(state.restoreMediaGate){const gate=state.restoreMediaGate;state.restoreMediaGate=null;state.restoreMediaEntered();await gate}return {data:{account_id:admin,assets}};}
   if(n==='v0_admin_media_revisions'){state.batch++;return {data:{account_id:admin,room,revisions:a.p_keys.filter(k=>bytes.has(k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};}
   return {error:{code:'PGRST202',message:'fixture unsupported'}};
  };
  await p.exposeFunction('__fixtureRPC',rpc);
  await p.exposeFunction('__fixtureOffscreenProof',()=>({emptyReads:off.emptyReads,attachedReads:off.attachedReads,attempts:state.attempts.get(offKey)||0}));
  await p.exposeFunction('__fixtureMedia',()=>{throw Error('unexpected write')});
  await p.exposeFunction('__fixtureInfo',key=>{state.info++;return bytes.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}}});
  await p.exposeFunction('__fixtureDownload',async key=>{assert(bytes.has(key));const b=bytes.get(key);state.attempts.set(key,(state.attempts.get(key)||0)+1);if(state.hold)await state.release;if(state.failOnce===key){state.failOnce=null;state.failed++;throw Error('controlled cold download failure')}state.downloads++;state.bytes+=b.length;return [...b]});
  await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
  await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
  await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  // E0 diagnostic only: no production hook, no new RPC, no payload or key logging.
  // Preserve native return values; record elapsed wall times and actual visible rAF observations.
  await p.addInitScript(({seed,message})=>{
   const events=[],available={idb:false,decrypt:false,url:false},clock=()=>performance.now();
   let sample=null,serial=0;
   const record=(kind,start)=>{if(events.length<4096)events.push({kind,start,end:clock()})};
   window.__instantSpan=(kind,run)=>{const start=clock();let result;try{result=run()}catch(e){record(kind,start);throw e}return Promise.resolve(result).finally(()=>record(kind,start))};
   try{const proto=IDBObjectStore.prototype,original=proto.get;proto.get=function(...args){const start=clock(),req=original.apply(this,args);if(this.name==='images'){const end=()=>record('idb.get',start);req.addEventListener('success',end,{once:true});req.addEventListener('error',end,{once:true})}return req};available.idb=proto.get!==original}catch{}
   // E2a aggregate-only write amplification baseline. No record identifiers or payloads.
   const pressure={scans:[],puts:{image:0,package:0,bytes:0},available:false};
   try{const proto=IDBObjectStore.prototype,all=proto.getAll,put=proto.put;proto.getAll=function(...args){const start=clock(),req=all.apply(this,args);if(this.name==='images')req.addEventListener('success',()=>{if(pressure.scans.length>=256)return;const rows=req.result||[];pressure.scans.push({count:rows.length,cipherBytes:rows.reduce((n,r)=>n+(Number.isSafeInteger(r?.size)&&r.size>0?r.size:0),0),ms:Math.round((clock()-start)*10)/10})},{once:true});return req};proto.put=function(...args){const req=put.apply(this,args);if(this.name==='images'){const r=args[0],kind=r?.mime==='application/x-0v-cache-package'?'package':'image',size=Number.isSafeInteger(r?.size)?r.size:0;req.addEventListener('success',()=>{pressure.puts[kind]++;pressure.puts.bytes+=size},{once:true})}return req};pressure.available=proto.getAll!==all&&proto.put!==put}catch{}
   window.__cachePressure=()=>({available:pressure.available,scans:pressure.scans.length,recordsScanned:pressure.scans.reduce((n,r)=>n+r.count,0),cipherBytesScanned:pressure.scans.reduce((n,r)=>n+r.cipherBytes,0),maxScanBytes:Math.max(0,...pressure.scans.map(r=>r.cipherBytes)),maxScanMs:Math.max(0,...pressure.scans.map(r=>r.ms)),puts:{...pressure.puts},limitations:'request success is not transaction commit; scan bytes not heap peak'});
   try{const proto=SubtleCrypto.prototype,original=proto.decrypt;proto.decrypt=function(...args){return window.__instantSpan('decrypt',()=>original.apply(this,args))};available.decrypt=proto.decrypt!==original}catch{}
   try{const original=URL.createObjectURL;URL.createObjectURL=function(...args){const start=clock();try{return original.apply(this,args)}finally{record('objectURL.create',start)}};available.url=URL.createObjectURL!==original}catch{}
   const visible=e=>{if(!e||!e.getClientRects().length)return false;const r=e.getBoundingClientRect(),v=visualViewport,s=getComputedStyle(e);return r.width>0&&r.height>0&&r.bottom>(v?.offsetTop||0)&&r.top<(v?.offsetTop||0)+(v?.height||innerHeight)&&s.visibility==='visible'&&s.display!=='none'};
   const stats=()=>{const raw=window.crmCacheStats?.()||{},s={...raw,...raw.ram};return Object.fromEntries(['downloads','downloadBytes','durableHits','metadataChecks','batchCalls','batchHits','batchRecordHits','prewarmProofReuses','decodeMs','decodeCount','prepareMs','displayCreated','displayReuse','packageRestores'].map(k=>[k,typeof s[k]==='number'?s[k]:null]))};
   const start=(label,at=clock())=>{const ticket=++serial;sample={label,at,text:null,image:null,before:stats(),after:null};const tick=()=>{if(ticket!==serial)return;const app=document.querySelector('#app');if(app&&!app.hidden&&app.dataset.screen==='chat'){const text=document.querySelector('[data-live-message-id="'+seed+'"]');if(sample.text===null&&visible(text)&&text.innerText.trim())sample.text=clock();const imgs=[...document.querySelectorAll('[data-live-message-id="'+message+'"] [data-image-state=ready] img')];if(sample.image===null&&imgs.some(i=>i.complete&&i.naturalWidth>0&&visible(i)))sample.image=clock()}if(sample.text!==null&&sample.image!==null){sample.after=stats();return}if(clock()-at<60000)requestAnimationFrame(tick)};requestAnimationFrame(tick)};
   document.addEventListener('click',e=>{if(e.target.closest?.('#contacts [data-id]'))start('tap')},true);
   if(location.search.includes('live=1'))start('navigation',0);
   window.__instantReport=()=>{if(!sample)return null;const rel=n=>n===null?null:Math.round((n-sample.at)*10)/10;const cutoff=sample.image??clock(),spans=events.filter(x=>x.end>=sample.at&&x.start<=cutoff).map(x=>({kind:x.kind,start:rel(x.start),end:rel(x.end),ms:Math.round((x.end-x.start)*10)/10}));return {label:sample.label,tapToTextMs:rel(sample.text),tapToFirstImageMs:rel(sample.image),available,before:sample.before,after:sample.after??stats(),spans,limitations:'rAF visible geometry and natural pixels, not compositor or native device; overlap is not causal blocking'}};
  },{seed,message});
  await p.goto(origin+'?medialab=1');
  const imgs=await p.evaluate(ds=>ds.map(([w,h])=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle='#335577';g.fillRect(0,0,w,h);return c.toDataURL('image/png').split(',')[1]}),dims);
  imgs.forEach((b,i)=>bytes.set(assets[i].storage_key,Buffer.from(b,'base64')));
  // Actual intercepted live room, delayed downloads, exact DOM and F5.
  await p.setViewportSize({width:390,height:844});let release;state.hold=true;state.release=new Promise(r=>release=r);
  await p.goto(origin+'?live=1&cachecheck=1');await p.locator('#contacts').getByText(name,{exact:true}).waitFor();
  // T4a: browser layout baseline, not physical safe-area/standalone proof.
  const layoutProof=[];
  for(const width of [320,375,390,430]){
   await p.setViewportSize({width,height:844});
   await p.evaluate(async()=>{for(let i=0;i<6;i++)await new Promise(requestAnimationFrame)});
   const q=await p.evaluate(()=>{const a=document.querySelector('#app'),d=a.querySelector('.directory'),l=d.querySelector('.contacts'),f=d.querySelector('.dir-bottom'),nav=f.querySelector('[data-mobile-nav]'),v=visualViewport,r=a.getBoundingClientRect(),panel=d.getBoundingClientRect(),list=l.getBoundingClientRect(),foot=f.getBoundingClientRect(),top=[...d.querySelectorAll('.filters>button.directory-group-toggle,.directory-primary-filters>button,#searchToggle,#directoryMenuButton')].map(b=>{const k=b.getBoundingClientRect();return {left:k.left,right:k.right,top:k.top,bottom:k.bottom,fit:b.scrollWidth<=b.clientWidth+1&&b.scrollHeight<=b.clientHeight+1,hit:b.contains(document.elementFromPoint(k.x+k.width/2,k.y+k.height/2))}});return {width:innerWidth,screen:a.dataset.screen,standalone:matchMedia('(display-mode: standalone)').matches,shellGap:v.offsetTop+v.height-r.bottom,panelGap:r.bottom-panel.bottom,listGap:foot.top-list.bottom,footerGap:panel.bottom-foot.bottom,footerPad:parseFloat(getComputedStyle(f).paddingBottom)||0,safe:parseFloat(getComputedStyle(a).getPropertyValue('--safe-visible-bottom'))||0,navHeight:nav.getBoundingClientRect().height,topValid:top.length===5&&top.every(b=>b.left>=v.offsetLeft-1&&b.right<=v.offsetLeft+v.width+1&&b.top>=v.offsetTop-1&&b.bottom<=v.offsetTop+v.height+1&&b.fit&&b.hit)}});
   assert(q.screen==='contacts'&&q.topValid&&q.navHeight>0&&q.footerPad>=q.safe-1&&['shellGap','panelGap','listGap','footerGap'].every(k=>Math.abs(q[k])<=1),JSON.stringify(q));layoutProof.push(q);
  }
  await p.setViewportSize({width:390,height:844});await p.locator('#contacts').getByText(name,{exact:true}).click();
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
  const coldInstant=await p.evaluate(()=>window.__instantReport());console.log('CACHE-INSTANT-ROOT-01 E1 controlled-cold '+engine.name()+' '+JSON.stringify(coldInstant));
  const after=await measure();assert(Math.max(...before.flatMap((r,i)=>r.slice(2).map((v,j)=>Math.abs(v-after[i][j+2]))))<=1);
  await p.waitForFunction(()=>window.crmCacheStats().durableWrites>=4,{},{timeout:30000});
  await p.waitForFunction(()=>window.crmCacheStats().packageWrites>=1,{},{timeout:30000});
  const pressure=await p.evaluate(()=>window.__cachePressure());assert(pressure.available&&pressure.scans>0&&pressure.puts.image>=4&&pressure.puts.package>=1&&pressure.cipherBytesScanned>0,JSON.stringify(pressure));console.log('CACHE-INSTANT-ROOT-01 E2a cold write baseline '+engine.name()+' '+JSON.stringify(pressure));
  const warm={...state};const warmAttempts=Array.from(state.attempts.values()).reduce((a,b)=>a+b,0);const restoreEntered=new Promise(r=>state.restoreMediaEntered=r);state.restoreMediaGate=new Promise(r=>unblockRestore=r);await p.reload();await Promise.race([restoreEntered,new Promise((_,reject)=>setTimeout(()=>reject(Error('warm restore media RPC not reached')),15000).unref())]);await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});assert.equal(await p.evaluate(()=>window.fixtureSubscriptions()),0,'resume before Realtime startup, not a timing guess');
  await p.waitForFunction(()=>window.__instantReport()?.tapToFirstImageMs!==null&&window.__instantReport()?.tapToTextMs!==null);const f5Instant=await p.evaluate(()=>window.__instantReport());console.log('CACHE-INSTANT-ROOT-01 E1 F5-held-media-RPC '+engine.name()+' '+JSON.stringify(f5Instant));
  const f5=await p.evaluate(()=>window.crmCacheStats());assert.equal(f5.batchRecordHits,4,'reuse encrypted batch records without a second IDB read');assert(f5.ram.decodeCount>=4&&Number.isFinite(f5.ram.decodeMs)&&f5.ram.displayCreated>=4,JSON.stringify(f5.ram));assert.equal(f5.downloads,0);assert.equal(f5.downloadBytes,0);assert(f5.durableHits>=4);assert(state.batch>warm.batch,'default metadata batch exercised');assert.equal(Array.from(state.attempts.values()).reduce((a,b)=>a+b,0),warmAttempts,'warm F5 cannot even attempt a storage download');
  console.log('CACHE-INSTANT-ROOT-01 E2a F5 scan baseline '+engine.name()+' '+JSON.stringify(await p.evaluate(()=>window.__cachePressure())));
  // T3b: synthetic visibility lifecycle with actual fresh thread projection.
  const foregroundBefore=await group.evaluate(e=>{window.__t3bTiles=[...e.querySelectorAll('.media-tile')];window.__t3bImgs=window.__t3bTiles.map(t=>t.querySelector('img'));return window.__t3bImgs.map(i=>i.currentSrc||i.src)});
  const foregroundAttempts=Array.from(state.attempts.values()).reduce((a,b)=>a+b,0);
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))});
  msgs[0].body='Tin mới';trace('hidden-mutation');
  try{await p.evaluate(()=>window.fixtureWake());assert.equal(await p.locator('[data-live-message-id="'+seed+'"]').innerText().then(x=>x.includes('Tin mẫu')),true);
  }finally{trace('resume-dispatch');await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));window.dispatchEvent(new Event('online'))});assert.equal(await p.evaluate(()=>window.fixtureSubscriptions()),0);unblockRestore()}
  try{await p.locator('[data-live-message-id="'+seed+'"]').getByText('Tin mới',{exact:true}).waitFor({timeout:15000})}catch(error){const dom=await p.evaluate(seed=>{const root=document.querySelector('#app'),node=document.querySelector('[data-live-message-id="'+seed+'"]');return {hidden:document.hidden,visibility:document.visibilityState,focused:document.hasFocus(),online:navigator.onLine,screen:root?.dataset.screen,rootHidden:root?.hidden,readStatus:root?.dataset.liveReadStatus,network:root?.dataset.sessionNetwork,openDialogs:document.querySelectorAll('dialog[open]').length,seedText:node?.innerText,cache:window.crmCacheStats?.()}},seed).catch(e=>({diagnosticError:String(e)}));console.error('T3b foreground timeout '+engine.name()+' '+JSON.stringify({rpcTrace,dom}));throw error}
  await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});assert.equal(await p.evaluate(()=>window.fixtureSubscriptions()),1);assert.equal(rpcTrace.filter(x=>x.name==='v0_admin_read'&&x.kindArg==='thread'&&x.seedBody==='Tin mới').length,1,'one fresh thread read for early resume burst');
  const foregroundAfter=await group.evaluate(e=>{const ts=[...e.querySelectorAll('.media-tile')],imgs=ts.map(t=>t.querySelector('img'));return {sameTiles:ts.every((t,i)=>t===window.__t3bTiles[i]),sameImgs:imgs.every((t,i)=>t===window.__t3bImgs[i]),urls:imgs.map(i=>i.currentSrc||i.src),pixels:imgs.every(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0)}});
  assert(foregroundAfter.sameTiles&&foregroundAfter.sameImgs&&foregroundAfter.pixels);assert.deepEqual(foregroundAfter.urls,foregroundBefore);assert.equal(Array.from(state.attempts.values()).reduce((a,b)=>a+b,0),foregroundAttempts);
  const pre=await measure();assets[3].width_px=90;assets[3].height_px=160;await p.evaluate(()=>window.fixtureWake());await p.waitForTimeout(800);const post=await measure();assert(Math.max(...pre.flatMap((r,i)=>r.map((v,j)=>Math.abs(v-post[i][j]))))<=1);
  assert.equal(state.downloads,warm.downloads,'Realtime metadata-only refresh must not redownload');
  await p.locator('.conversation .panel-head [data-go=contacts]').click();await p.locator('#contacts').getByText(name,{exact:true}).waitFor();await p.locator('#contacts').getByText(name,{exact:true}).click();await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});await p.waitForFunction(()=>{const r=window.__instantReport();return r?.label==='tap'&&r.tapToTextMs!==null&&r.tapToFirstImageMs!==null});const warmInstant=await p.evaluate(()=>window.__instantReport());console.log('CACHE-INSTANT-ROOT-01 E1 warm-return '+engine.name()+' '+JSON.stringify(warmInstant));
  // E2b: migrate existing bytes only in the disposable browser, with a real second tab blocking upgrade.
  const attemptsBeforeUpgrade=Array.from(state.attempts.values()).reduce((a,b)=>a+b,0);
  await p.goto(origin+'?medialab=1');
  const blocker=await context.newPage();
  await blocker.route(origin+'?migration-blocker=1',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>fixture blocker</title>'}));
  await blocker.goto(origin+'?migration-blocker=1');
  await blocker.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('0v-image-cache-v1',1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{window.__oldCache=r.result;resolve()}}));
  await p.evaluate(()=>{window.__migrationBlocked=false;window.__migration=new Promise((resolve,reject)=>{const r=indexedDB.open('0v-image-cache-v1',2);r.onblocked=()=>window.__migrationBlocked=true;r.onerror=()=>reject(r.error);r.onupgradeneeded=()=>r.transaction.objectStore('images').createIndex('cache-eviction-v2',['expires','at','size']);r.onsuccess=()=>{r.result.close();resolve(true)}})});
  await p.waitForFunction(()=>window.__migrationBlocked);
  await blocker.close();
  assert(await p.evaluate(()=>window.__migration));
  const migration=await p.evaluate(async()=>{const name='0v-image-cache-v1',open=version=>new Promise((resolve,reject)=>{const r=version?indexedDB.open(name,version):indexedDB.open(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});let legacyError;try{const old=await open(1);old.close()}catch(e){legacyError=e.name}const db=await open();const result=await new Promise((resolve,reject)=>{const tx=db.transaction('images','readonly'),s=tx.objectStore('images'),r=s.count();tx.oncomplete=()=>resolve({count:r.result,index:s.indexNames.contains('cache-eviction-v2'),version:db.version,legacyError});tx.onerror=()=>reject(tx.error)});db.close();return result});
  assert(migration.version===2&&migration.index&&migration.count>=5&&migration.legacyError==='VersionError',JSON.stringify(migration));
  await p.goto(origin+'?live=1&cachecheck=1');
  await p.waitForFunction(()=>window.crmCacheStats?.().evictionKeyScans>=1);
  if(!await group.isVisible())await p.locator('#contacts').getByText(name,{exact:true}).click();
  await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});
  await p.waitForFunction(()=>window.crmCacheStats().packageWrites>=1,{},{timeout:30000});
  const indexed=await p.evaluate(()=>window.crmCacheStats());
  assert(indexed.evictionKeyScans>=2&&!(indexed.evictionFullScans>0),JSON.stringify(indexed));assert.equal(indexed.downloads,0);assert.equal(indexed.downloadBytes,0);assert.equal(Array.from(state.attempts.values()).reduce((a,b)=>a+b,0),attemptsBeforeUpgrade);
  console.log('CACHE-INSTANT-ROOT-01 E2b indexed compatibility '+engine.name()+' '+JSON.stringify({migration,keyScans:indexed.evictionKeyScans,fullScans:indexed.evictionFullScans||0,downloads:indexed.downloads,bytes:indexed.downloadBytes}));
  console.log('MEDIA-CACHE-FRAME live '+engine.name()+' '+JSON.stringify({f5Downloads:f5.downloads,f5Bytes:f5.downloadBytes,durableHits:f5.durableHits,batch:state.batch-warm.batch,metadataGeometryStable:true,controlledColdPending:pending,failed,recoveredPixels:pixels,attempts:assets.map(a=>state.attempts.get(a.storage_key)),foreground:{sameTiles:foregroundAfter.sameTiles,sameImgs:foregroundAfter.sameImgs,pixels:foregroundAfter.pixels,extraAttempts:0},layoutProof}));
  // E2c E2a: switch only the existing live fixture to the opt-in owner after the legacy proof.
  const roomAttempts=Array.from(state.attempts.values()).reduce((a,b)=>a+b,0);
  await p.goto(origin+'?live=1&cachecheck=1&cachepackage=rooms');
  if(!await group.isVisible()){await p.locator('#contacts').getByText(name,{exact:true}).waitFor();await p.locator('#contacts').getByText(name,{exact:true}).click()}
  await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});
  await p.waitForFunction(()=>window.crmCacheStats()?.roomPackageWrites>=1,{},{timeout:30000});
  const roomWrite=await p.evaluate(()=>window.crmCacheStats());assert(roomWrite.roomPackageBytes>0&&roomWrite.roomPackageRoomPuts>=1);
  // Cache transaction completion does not prove that the route owner has persisted chat.
  // Observe the existing saveView output; never seed or override the saved route in this fixture.
  const routeProof=()=>p.evaluate(({admin,contact})=>{let saved=null;try{saved=JSON.parse(sessionStorage.getItem('0v.view.v1:'+admin)||'null')}catch{}const app=document.querySelector('#app');return {screen:app?.dataset.screen,hidden:app?.hidden,storedScreen:saved?.screen??null,storedContactMatches:saved?.contact===contact,subscriptions:window.fixtureSubscriptions?.()??0,composerInert:app?.querySelector('form.composer')?.inert??null,roomWrites:window.crmCacheStats?.()?.roomPackageWrites??0,roomRestores:window.crmCacheStats?.()?.roomPackageRestores??0,packageErrors:window.crmCacheStats?.()?.packageErrors??0}}, {admin,contact});
  try{await p.waitForFunction(({admin,contact})=>{let v;try{v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+admin)||'null')}catch{return false}const a=document.querySelector('#app');return a&&!a.hidden&&a.dataset.screen==='chat'&&v?.screen==='chat'&&v.contact===contact&&window.fixtureSubscriptions?.()>0},{admin,contact},{timeout:15000})}catch(e){console.log('E2c before reload route proof '+engine.name()+' '+JSON.stringify(await routeProof()));throw e}
  const beforeRoomReload=await routeProof();console.log('E2c saved route before reload '+engine.name()+' '+JSON.stringify(beforeRoomReload));
  const traceStart=Date.now(),roomEntered=new Promise(r=>state.restoreMediaEntered=r);state.restoreMediaGate=new Promise(r=>unblockRestore=r);
  try{
   await p.reload();
   try{await Promise.race([roomEntered,new Promise((_,reject)=>setTimeout(()=>reject(Error('E2c held media RPC not reached')),15000).unref())])}catch(e){console.log('E2c reload diagnostic '+engine.name()+' '+JSON.stringify({before:beforeRoomReload,after:await routeProof(),rpc:rpcTrace.filter(x=>x.at>=traceStart).map(x=>({name:x.name,kind:x.kindArg})).slice(-24)}));throw e}
   await group.locator('[data-image-state=ready]').nth(3).waitFor({state:'attached'});
   const f=await p.evaluate(()=>window.crmCacheStats());assert(f.roomPackageRestores>=1&&f.packageRestores>=1&&f.downloads===0&&f.downloadBytes===0&&f.durableHits>=4,JSON.stringify(f));
   assert.equal(Array.from(state.attempts.values()).reduce((a,b)=>a+b,0),roomAttempts);assert.equal(await p.evaluate(()=>window.fixtureSubscriptions()),0);
   console.log('CACHE-INSTANT-ROOT-01 E2c E2a live F5 '+engine.name()+' '+JSON.stringify({roomWrites:roomWrite.roomPackageWrites,roomBytes:roomWrite.roomPackageBytes,roomPuts:roomWrite.roomPackageRoomPuts,restored:f.roomPackageRestores,downloads:f.downloads,bytes:f.downloadBytes,durableHits:f.durableHits}));
  }finally{unblockRestore()}
  // P0 production-shaped delayed attachment: no second message event on attach.
  await p.waitForFunction(()=>window.fixtureSubscriptions()===1,{}, {timeout:15000});
  const late='50000000-0000-4000-8000-000000000099',lateKey='fixture/late-order.png';
  const lateNode=p.locator('[data-live-message-id="'+late+'"]');
  msgs.push({id:late,conversation_id:room,sender_account_id:admin,body:'',created_at:new Date().toISOString()});
  await p.evaluate(()=>window.fixtureWake());
  await lateNode.getByText('Chưa nhận được nội dung đính kèm',{exact:true}).waitFor({timeout:15000});
  assert.equal(await lateNode.count(),1);
  assert.equal(await lateNode.locator('[data-live-media-key]').count(),0);
  await p.waitForFunction(({admin,contact})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+admin)||'null');return v?.screen==='chat'&&v.contact===contact},{admin,contact},{timeout:15000});
  await p.reload();
  await lateNode.getByText('Chưa nhận được nội dung đính kèm',{exact:true}).waitFor({timeout:15000});
  await p.waitForFunction(()=>window.fixtureSubscriptions()===1,{}, {timeout:15000});
  assert.equal(await lateNode.count(),1);
  bytes.set(lateKey,bytes.get(assets[0].storage_key));
  assets.push({id:'60000000-0000-4000-8000-000000000099',message_id:late,conversation_id:room,owner_account_id:admin,kind:'image',mime_type:'image/png',storage_key:lateKey,width_px:dims[0][0],height_px:dims[0][1],sort_index:0,deleted_at:null});
  // Deliberately no fixtureWake: production publication excludes media assets.
  await lateNode.locator('[data-image-state=ready] img').waitFor({state:'attached',timeout:45000});
  assert.equal(await lateNode.count(),1);assert.equal(await lateNode.getByText('Chưa nhận được nội dung đính kèm',{exact:true}).count(),0);
  assert.equal(state.attempts.get(lateKey),1);
  console.log('MESSAGE-CONTENT-RECOVERY-01 '+engine.name()+' same ID, F5 pending, no second event, one download; fixture only');
  // Offscreen late attach while the first room remains selected, unchanged latestAt, no second event.
  off.at=new Date().toISOString();off.enabled=true;await p.evaluate(()=>window.fixtureWake());
  await p.waitForFunction(async()=>{const r=await window.__fixtureOffscreenProof();return r.emptyReads>=1&&window.crmCacheStats()?.packageSnapshotCount>=2},{},{timeout:45000});
  const offBefore={emptyReads:off.emptyReads,attachedReads:off.attachedReads,attempts:state.attempts.get(offKey)||0,sequence:off.sequence.slice()};
  assert(offBefore.emptyReads>=1&&offBefore.attachedReads===0&&offBefore.attempts===0&&offBefore.sequence.every(x=>x.phase==='empty'),JSON.stringify(offBefore));
  console.log('MESSAGE-CONTENT-RECOVERY-01 offscreen before attachment '+engine.name()+' '+JSON.stringify(offBefore));
  assert.equal(await lateNode.count(),1);
  const attachAt=Date.now();
  bytes.set(offKey,bytes.get(assets[0].storage_key));
  off.assets.push({id:'60000000-0000-4000-8000-000000000098',message_id:offMsg,conversation_id:offRoom,owner_account_id:admin,kind:'image',mime_type:'image/png',storage_key:offKey,width_px:dims[0][0],height_px:dims[0][1],sort_index:0,deleted_at:null});
  await p.waitForFunction(async()=>{const r=await window.__fixtureOffscreenProof();return r.attachedReads>=1&&r.attempts===1&&window.crmCacheStats()?.prewarm?.imagesReady===window.crmCacheStats()?.prewarm?.images},{},{timeout:75000});
  const offAfter={emptyReads:off.emptyReads,attachedReads:off.attachedReads,downloads:state.attempts.get(offKey),sequence:off.sequence.slice(),attachAt};
  assert(offAfter.emptyReads>=offBefore.emptyReads&&offAfter.attachedReads>=1&&offAfter.downloads===1&&offAfter.sequence.length===offAfter.emptyReads+offAfter.attachedReads&&offAfter.sequence.some(x=>x.phase==='empty'&&x.at<=attachAt)&&offAfter.sequence.some(x=>x.phase==='attached'&&x.at>=attachAt),JSON.stringify(offAfter));
  console.log('MESSAGE-CONTENT-RECOVERY-01 offscreen before opening '+engine.name()+' '+JSON.stringify(offAfter));
  assert.equal(await lateNode.count(),1,'offscreen recovery cannot replace selected room');
  assert.equal(await p.locator('[data-live-message-id="'+offMsg+'"]').count(),0);
  await p.locator('.conversation .panel-head [data-go=contacts]').click();await p.locator('#contacts').getByText(offName,{exact:true}).click();
  const offNode=p.locator('[data-live-message-id="'+offMsg+'"]');await offNode.locator('[data-image-state=ready] img').waitFor({state:'attached',timeout:15000});
  assert.equal(await offNode.count(),1);assert.equal(state.attempts.get(offKey),1,'prewarmed image cannot redownload on open');
  console.log('MESSAGE-CONTENT-RECOVERY-01 offscreen '+engine.name()+' '+JSON.stringify({emptyReads:off.emptyReads,attachedReads:off.attachedReads,downloads:state.attempts.get(offKey),sameId:true}));
  await indexedIntegratedRooms(engine,browser);
  await indexedPressure(engine,browser);
  await indexedRooms(engine,browser);
 }finally{unblockRestore();await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
