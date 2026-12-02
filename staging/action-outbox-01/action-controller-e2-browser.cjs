const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const core=fs.readFileSync('staging/action-outbox-01/outbox.mjs','utf8').replace('export async function createOutbox','async function createOutbox');
const session=fs.readFileSync('staging/action-outbox-01/session-e2.mjs','utf8').replace('export function createOutboxSession','function createOutboxSession');
const bridge=require('./action-controller-e2.cjs');const h=fs.readFileSync('index.html','utf8'),legacySource=h.slice(h.indexOf('const ActionController=(()=>{'),h.indexOf('\nconst MediaController={',h.indexOf('const ActionController=(()=>{'))).replace('const ActionController=','const LegacyActionController=')+'\nwindow.LegacyActionController=LegacyActionController;';
const source=core+'\n'+session+'\n'+bridge+'\n'+legacySource+'\nwindow.createOutbox=createOutbox;window.createOutboxSession=createOutboxSession;';
(async()=>{for(const engine of [chromium,webkit]){const browser=await engine.launch();try{const ctx=await browser.newContext();await ctx.route('http://localhost:18766/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><textarea id="draft"></textarea><div id="pending"></div>'}));const p=await ctx.newPage();await p.goto('http://localhost:18766/');await p.addScriptTag({content:source});
 const f=await p.evaluate(async()=>{let online=false,network=0;const scope={account:crypto.randomUUID(),fence:'E2-fixture'},a={contact:crypto.randomUUID(),room:crypto.randomUUID()},b={contact:crypto.randomUUID(),room:crypto.randomUUID()},legacy={contact:crypto.randomUUID(),room:crypto.randomUUID()};const draft=document.querySelector('#draft'),pending=document.querySelector('#pending');let cleared=0;
 const o=await createOutbox({scope,isAuthorized:()=>true,send:()=>{network++;throw Error('unexpected network')},verifyAck:()=>false,classify:()=> 'transient',online:()=>online});
 const s=createOutboxSession({controller:ActionController,outbox:o,authorized:()=>true,online:()=>online,visible:()=>true,project:rows=>{pending.replaceChildren(...rows.map(r=>Object.assign(document.createElement('p'),{textContent:r.body})))},accepted:()=>{draft.value='';cleared++}});
 await s.start();draft.value='text fixture';const body=draft.value;const intent={account:scope.account,...a,body,assets:[],valid:()=>draft.value===body};const results=await Promise.all(Array.from({length:20},()=>s.admit(intent)));const text=(await o.list())[0];
 const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;canvas.getContext('2d').fillRect(0,0,2,2);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
 draft.value='caption';const media=await s.admit({account:scope.account,...b,body:'caption',assets:Array.from({length:8},()=>({blob,sha256,width:2,height:2})),valid:()=>draft.value==='caption'});
 let legacyDenied=false;try{await ActionController.runText({account:scope.account,contact:legacy.contact,body:'unknown',valid:()=>true,sessionValid:()=>true},()=>{throw Error('lost old ACK')})}catch{}
 const denied=await s.admit({account:scope.account,...legacy,body:'different',assets:[],valid:()=>true});legacyDenied=denied.status==='legacy-unknown';
 let legacyCalls=0;const legacyConflict=await LegacyActionController.runText({account:scope.account,contact:a.contact,body:'text fixture',valid:()=>true,sessionValid:()=>true},()=>{legacyCalls++});const legacyDifferent=await LegacyActionController.runText({account:scope.account,contact:a.contact,body:'different',valid:()=>true,sessionValid:()=>true},()=>{legacyCalls++});const rows=await o.list();const out={legacyCalls,legacyConflict,legacyDifferent,scope,a,b,textKey:text.key,mediaKey:media.key,assetIds:media.assetIds,sha256,network,cleared,count:rows.length,projected:pending.children.length,accepted:results.filter(x=>x.status==='accepted').length,legacyDenied,draft:draft.value};await s.stop();return out});
 assert.equal(f.network,0);assert.equal(f.legacyCalls,0);assert.equal(f.legacyConflict,'conflict');assert.equal(f.legacyDifferent,'conflict');assert.equal(f.cleared,2);assert.equal(f.count,2);assert.equal(f.projected,2);assert.equal(f.accepted,1);assert.equal(f.legacyDenied,true);assert.equal(f.draft,'');assert.equal(f.assetIds.length,8);
 await p.reload();await p.addScriptTag({content:source});const final=await p.evaluate(async f=>{let online=false,calls=0,restored=0,canonical=new Map();const o=await createOutbox({onAck:(r,a,valid)=>ActionController.acknowledgeOutbox(r,valid),scope:f.scope,isAuthorized:()=>true,send:async r=>{calls++;if(r.key===f.mediaKey){if(JSON.stringify(r.assets.map(a=>a.id))!==JSON.stringify(f.assetIds)||r.assets.some(a=>a.sha256!==f.sha256))throw Error('asset identity changed')}else if(r.key!==f.textKey)throw Error('text identity changed');canonical.set(r.key,r.key.slice(3));return {kind:r.assets.length?'media':'text',id:canonical.get(r.key)}},verifyAck:(r,ack)=>ack.id===r.key.slice(3),classify:()=> 'permanent',online:()=>online});
 const s=createOutboxSession({controller:ActionController,outbox:o,authorized:()=>true,online:()=>online,visible:()=>true,project:rows=>{restored=rows.length},accepted:()=>{}});
 await s.start();const before=restored;online=true;window.dispatchEvent(new Event('online'));const deadline=Date.now()+5000;while(restored&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));const recent=await s.admit({account:f.scope.account,...f.a,body:'text fixture',assets:[],valid:()=>true});let oldCalls=0;const oldRecent=await LegacyActionController.runText({account:f.scope.account,contact:f.a.contact,body:'text fixture',valid:()=>true,sessionValid:()=>true},()=>{oldCalls++});const out={before,after:restored,calls,canonical:canonical.size,recent:recent.status,key:recent.key,oldRecent,oldCalls};await s.stop({revoke:true});return out},f);
 assert.deepEqual(final,{before:2,after:0,calls:2,canonical:2,recent:'recent-legacy',key:f.textKey,oldRecent:'recent',oldCalls:0});console.log('ACTION-OUTBOX E2a '+engine.name()+' PASS: exact ActionController bridge, atomic local IDs/payload, legacy unknown ACK blocked, 20 attempts, text and 8 images, immediate isolated UI projection, reconnect/F5, recent ACK dedup; synthetic adapter');

 // Simulate storage abort after legacy marker but before durable admission. Same
 // session must recover reserved ID; different session must never inherit it.
 const race=await p.evaluate(async()=>{
  const scope={account:crypto.randomUUID(),fence:'reservation-original'},contact=crypto.randomUUID(),room=crypto.randomUUID(),body='reservation fixture';
  let calls=0,verifyCalls=0,t=0;
  const box=await createOutbox({scope,isAuthorized:()=>true,send:async r=>{calls++;return {kind:'text',id:r.key.slice(3)}},verifyAck:()=>++verifyCalls>1,classify:()=> 'transient',online:()=>true,now:()=>t,onAck:(r,a,v)=>ActionController.acknowledgeOutbox(r,v)});
  const intent={account:scope.account,contact,room,body,assets:[],valid:()=>true};
  const fault={...box,admit:async(i,v,reservation)=>{reservation.reserve({key:'0v:'+crypto.randomUUID(),assetIds:[]});throw Error('fixture transaction aborted')}};
  let aborted=false;try{await ActionController.admitOutbox({...intent,outbox:fault})}catch{aborted=true}
  const journal=JSON.parse(localStorage.getItem('0v.action.text.v1')),marker=Object.values(journal).find(x=>x.outboxFence===scope.fence);
  const other=await createOutbox({scope:{...scope,fence:'reservation-different'},isAuthorized:()=>true,send:()=>{throw Error('foreign send')},verifyAck:()=>false,classify:()=> 'permanent',online:()=>true});
  const denied=await ActionController.admitOutbox({...intent,outbox:other});other.close();
  const recovered=await ActionController.admitOutbox({...intent,outbox:box});
  const first=await box.wake();t=1000;const second=await box.wake();const left=(await box.list()).length;
  box.close();return {aborted,denied:denied.status,recovered:recovered.key===marker.key,first,second,calls,verifyCalls,left};
 });
 assert.deepEqual(race,{aborted:true,denied:'legacy-unknown',recovered:true,first:'retry',second:'acknowledged',calls:1,verifyCalls:2,left:0});
 console.log('ACTION-OUTBOX E3e '+engine.name()+' PASS: reservation crash exact ID, different session blocked, persisted canonical receipt retries read only, one writer call');

 // First text for a contact without a conversation. Existing writer creates room;
 // a canonical receipt survives F5 and retries read-only without a second write.
 const firstRoom=await p.evaluate(async()=>{
  const scope={account:crypto.randomUUID(),fence:'first-room'},contact=crypto.randomUUID(),room=crypto.randomUUID(),id=crypto.randomUUID();let calls=0,verified=0,t=0;
  const options={scope,isAuthorized:()=>true,send:async r=>{if(r.room!==null||r.assets.length)throw Error('unexpected first room');calls++;return {kind:'text',id,room}},verifyAck:(r,a)=>{if(a.room!==room||a.id!==id)throw Error('receipt room missing');return ++verified===2},classify:()=> 'transient',online:()=>true,now:()=>t,onAck:(r,a,v)=>ActionController.acknowledgeOutbox(r,v)};
  let box=await createOutbox(options);const intent={account:scope.account,contact,room:null,body:'first message fixture',assets:[],valid:()=>true};
  const admitted=await ActionController.admitOutbox({...intent,outbox:box}),first=await box.wake();box.close();
  box=await createOutbox(options);const rows=await box.list();t=1000;const second=await box.wake(),left=(await box.list()).length;box.close();
  return {admitted:admitted.status,receiptRoom:rows[0]?.receipt?.room===room,sameKey:rows[0]?.key===admitted.key,first,second,left,calls,verified};
 });assert.deepEqual(firstRoom,{admitted:'accepted',receiptRoom:true,sameKey:true,first:'retry',second:'acknowledged',left:0,calls:1,verified:2});
 console.log('ACTION-OUTBOX E3f '+engine.name()+' PASS: first text without room, persisted server room, reopen, canonical read-only retry');
 }finally{await browser.close()}}})().catch(e=>{console.error(e);process.exitCode=1});
