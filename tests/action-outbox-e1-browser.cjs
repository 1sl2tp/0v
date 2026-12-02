// ACTION-OUTBOX-01 E1: exact ActionController source, actual IndexedDB/AES-GCM/Web Locks.
// No app network or production transport. The callback is a test-only canonical authority.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const html=fs.readFileSync('index.html','utf8');
const source=html.slice(html.indexOf('const ActionController=(()=>{'),html.indexOf('const MediaController={'));
assert(source.includes('function createOutbox'));
const origin='https://outbox.invalid/';
const account='00000000-0000-4000-8000-000000000001',session='00000000-0000-4000-8000-000000000002',contact='00000000-0000-4000-8000-000000000003',room='00000000-0000-4000-8000-000000000004',contact2='00000000-0000-4000-8000-000000000005',room2='00000000-0000-4000-8000-000000000006',accountB='00000000-0000-4000-8000-000000000007',sessionB='00000000-0000-4000-8000-000000000008';
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch(),ctx=await browser.newContext(),a=await ctx.newPage(),b=await ctx.newPage();
 const calls=[],commits=new Map();let lose=true,hold=null,entered=null;
 try{
  for(const p of [a,b]){
   await p.route('**/*',r=>r.request().url()===origin?r.fulfill({contentType:'text/html',body:'<!doctype html><script>'+source+';window.A=ActionController;window.now=100000;window.valid=true;window.online=true;window.allowed=true;window.box=A.createOutbox({clock:()=>window.now});</script>'}):r.abort());
   await p.exposeFunction('authority',async x=>{calls.push(x);if(hold){entered?.();await hold}if(!commits.has(x.key))commits.set(x.key,{key:x.key,account:x.account,room:x.room,messageId:'10000000-0000-4000-8000-'+String(commits.size+1).padStart(12,'0'),assetIds:x.assetIds});const ack=commits.get(x.key);if(lose){lose=false;return {lost:true}}return {ack}});
   await p.goto(origin);
  }
  const activate=(p,ac=account,se=session)=>p.evaluate(async ({account,session})=>{window.handle=await box.activate({account,session,valid:()=>window.valid});return handle},{account:ac,session:se});
  const enqueue=(p,body,withMedia=false,c=contact,r=room,n=1)=>p.evaluate(async ({body,withMedia,contact,room,n})=>{const items=[];if(withMedia){const c=document.createElement('canvas');c.width=10;c.height=20;c.getContext('2d').fillRect(0,0,10,20);const blob=await new Promise(r=>c.toBlob(r,'image/png'));items.push({blob,mime:'image/png',width:10,height:20})}return Promise.all(Array.from({length:n},()=>box.enqueue(handle,{contact,room,body,items,valid:()=>window.valid})))},{body,withMedia,contact:c,room:r,n});
  const list=p=>p.evaluate(()=>box.list(handle,()=>window.valid));
  const drain=p=>p.evaluate(()=>box.drain(handle,{valid:()=>window.valid,online:()=>window.online,authorize:async()=>window.allowed,execute:async (x,guard)=>{await guard();const out=await authority({key:x.entry.key,account:x.entry.account,room:x.entry.room,assetIds:x.entry.assetIds,body:x.body,items:await Promise.all(x.items.map(async y=>({id:y.id,sha256:y.sha256,bytes:[...new Uint8Array(await y.blob.arrayBuffer())]})))});if(out.lost)throw Object.assign(Error('network'),{code:'network'});return out.ack}}));
  const h=await activate(a);assert.deepEqual(await activate(b),h);
  const repeated=await enqueue(a,'',true,contact,room,20);assert.equal(repeated.filter(x=>x.status==='accepted').length,1);assert.equal(new Set(repeated.map(x=>x.key)).size,1);
  const key=repeated[0].key,assetIds=repeated[0].assetIds;
  const cross=await enqueue(b,'',true);assert.equal(cross[0].status,'duplicate');assert.equal(cross[0].key,key);
  const second=(await enqueue(a,'Tin kế tiếp',false))[0],other=(await enqueue(b,'Khách B',false,contact2,room2))[0];assert.equal(second.status,'accepted');assert.equal(other.status,'accepted');
  assert.equal((await list(a)).length,3);assert.equal(calls.length,0);
  // Verify encrypted persisted payload, not a plaintext localStorage replay.
  const stored=await a.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('0v.action.outbox.v1');r.onsuccess=()=>{const db=r.result,t=db.transaction(['control','payload'],'readonly'),a=t.objectStore('control').get('active'),p=t.objectStore('payload').getAll();t.oncomplete=()=>{resolve({extractable:a.result.key.extractable,rows:p.result.map(x=>({keys:Object.keys(x),header:x.header.data instanceof ArrayBuffer,parts:x.parts.every(y=>y.data instanceof ArrayBuffer)})),ls:localStorage.length});db.close()};t.onerror=()=>reject(t.error)}}));
  assert.equal(stored.extractable,false);assert.equal(stored.ls,0);assert.equal(stored.rows.length,3);assert(stored.rows.every(x=>x.header&&x.parts&&x.keys.join(',')==='key,header,parts'));
  await a.evaluate(()=>window.online=false);assert.equal((await drain(a)).status,'paused');assert.equal(calls.length,0);await a.evaluate(()=>window.online=true);
  let release;hold=new Promise(r=>release=r);const inFlight=new Promise(r=>entered=r);const first=drain(a);await inFlight;assert.equal((await drain(b)).status,'busy');release();hold=null;entered=null;
  assert.equal((await first).status,'retry');assert.equal(calls.length,1);assert.equal(commits.size,1);
  assert.deepEqual(calls[0].assetIds,assetIds);assert.equal(calls[0].key,key);assert.equal(createHash('sha256').update(Buffer.from(calls[0].items[0].bytes)).digest('hex'),calls[0].items[0].sha256);
  await a.reload();assert.deepEqual(await activate(a),h);const after=await list(a);assert.equal(after[0].key,key);assert.equal(after[0].state,'retry');
  await a.evaluate(()=>window.now+=2000);assert.equal((await drain(a)).status,'acked');assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(commits.size,1);
  assert.equal((await drain(a)).key,second.key);assert.equal((await drain(a)).key,other.key);assert.equal(commits.size,3);assert.equal((await list(a)).length,0);
  // Room revoke erases pending bytes and blocks the same unresolved contact;
  // no cross-account projection or stale tab resumption.
  const revoked=(await enqueue(a,'Phòng bị thu hồi',true,contact2,room2))[0];assert.equal(revoked.status,'accepted');
  assert.equal(await a.evaluate(({contact,room})=>box.revokeRoom(handle,contact,room,()=>window.valid),{contact:contact2,room:room2}),1);
  assert.equal((await enqueue(a,'Không tạo ID mới',false,contact2,room2))[0].status,'review');
  const old=(await enqueue(a,'Chờ khi đổi tài khoản',true))[0];assert.equal(old.status,'accepted');
  const next=await activate(b,accountB,sessionB);assert.notEqual(next.generation,h.generation);
  await assert.rejects(list(a),/outbox_scope/);await assert.rejects(activate(a),/outbox_revoked_session/);
  assert.equal((await list(b)).length,0);assert.equal((await drain(b)).status,'idle');
  const count=await b.evaluate(()=>new Promise(resolve=>{const q=indexedDB.open('0v.action.outbox.v1');q.onsuccess=()=>{const d=q.result,t=d.transaction('payload','readonly'),n=t.objectStore('payload').count();t.oncomplete=()=>{resolve(n.result);d.close()}}}));assert.equal(count,0);
  assert.equal(await b.evaluate(()=>box.revoke(handle)),true);await assert.rejects(activate(b,accountB,sessionB),/outbox_revoked_session/);
  console.log('ACTION-OUTBOX-01 E1 '+engine.name()+' PASS: actual IDB AES-GCM; 20 repeat one ID, 2 tabs drain one lease, FIFO text/media/room, offline paused, lost ACK F5 exact bytes/key/assets, 3 canonical fixture commits, room/account revoke and zero retained payload, stale session denied; no runtime composer or production network.');
 }finally{await ctx.close();await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
