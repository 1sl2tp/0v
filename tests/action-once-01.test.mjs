import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
const html=fs.readFileSync('index.html','utf8');
const slice=(a,b)=>{const x=html.indexOf(a),y=html.indexOf(b,x);assert(x>=0&&y>x);return html.slice(x,y)};
const ActionController=new Function(slice('const ActionController=(()=>{','const MediaController={')+';return ActionController')();
test('20 admissions, independent owner/key, stale release',()=>{
 const a={},b={},first=ActionController.claim(a,'send');
 assert(first);assert.equal(Array.from({length:20},()=>ActionController.claim(a,'send')).filter(Boolean).length,0);
 const share=ActionController.claim(a,'share'),other=ActionController.claim(b,'send');assert(share&&other);
 assert(ActionController.release(first));const next=ActionController.claim(a,'send');assert(next);assert.equal(ActionController.release(first),false);assert(ActionController.busy(a,'send'));assert(ActionController.release(next));assert(ActionController.release(share));assert(ActionController.release(other));
});
test('actual DraftMedia ingestion: same bytes same room, separate room, new draft, same name different bytes',async()=>{
 const M={draftKind:f=>f.size?'file':null,normalizeMime:s=>s};
 const D=new Function('MediaController','crypto','URL',slice('const DraftMedia=(()=>{','function renderDraftMedia()')+';return DraftMedia')(M,webcrypto,{revokeObjectURL(){}});
 const f=s=>new Blob([s],{type:'text/plain'});const opts={allowFiles:true,valid:()=>true,onState:()=>{}};
 let r=await D.ingest('a',Array.from({length:20},()=>f('x')),opts);assert.equal(r.accepted,1);assert.equal(r.duplicate,19);
 r=await D.ingest('a',[f('x'),f('y')],opts);assert.equal(r.accepted,1);assert.equal(r.duplicate,1);assert.equal(D.list('a').length,2);
 r=await D.ingest('b',[f('x')],opts);assert.equal(r.accepted,1);D.remove('a',D.list('a')[0].key);r=await D.ingest('a',[f('x')],opts);assert.equal(r.accepted,1);
});
test('financial text and caption explicit confirmation gates and share admission wired',()=>{
 assert.equal((html.match(/text:'Xác nhận gửi cho '\+contact.name,once:true/g)||[]).length,2);
 assert(html.includes("ActionController.claim(d,'commit')"));
 assert(html.includes("ActionController.claim(share,'native-share')"));
 assert(html.includes("share.disabled=!canShare||ActionController.busy(share,'native-share')"));
});

function journalFixture(){
 const data=new Map(),held=new Set(),waiters=new Map();let now=100000;
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 const locks={async request(key,options,fn){
  while(held.has(key)){if(options.ifAvailable)return fn(null);await new Promise(resolve=>{const q=waiters.get(key)||[];q.push(resolve);waiters.set(key,q)})}
  held.add(key);try{return await fn({name:key})}finally{held.delete(key);const q=waiters.get(key)||[];waiters.delete(key);q.forEach(resolve=>resolve())}
 }};
 return {data,env:{storage,locks,crypto:webcrypto,now:()=>now},advance:n=>now+=n};
}
const command=(overrides={})=>({account:'fixture-account',contact:'fixture-contact',body:'Công nợ mẫu 123',valid:()=>true,sessionValid:()=>true,...overrides});
test('journal F5 retry, immutable payload, recent ACK, intentional repeat, account and contact scope',async()=>{
 const f=journalFixture(),p=command(),keys=[];
 await assert.rejects(ActionController.runText(p,async r=>{keys.push(r.key);throw Error('lost ACK after commit')},f.env));
 const reloaded=new Function(slice('const ActionController=(()=>{','const MediaController={')+';return ActionController')();
 assert.equal(await reloaded.textPending(p.account,p.contact,f.env),true);
 assert.equal(await reloaded.runText(command({body:'different'}),()=>assert.fail('conflicting body ran'),f.env),'conflict');
 assert.equal(await reloaded.runText(p,async(r,ack)=>{keys.push(r.key);await ack()},f.env),'executed');
 assert.equal(keys[0],keys[1]);assert.equal(await reloaded.textPending(p.account,p.contact,f.env),false);
 assert.equal(await reloaded.runText(p,()=>assert.fail('recent duplicate ran'),f.env),'recent');
 const raw=[...f.data.values()][0];for(const privateValue of [p.body,p.account,p.contact])assert(!raw.includes(privateValue));
 f.advance(5001);await reloaded.runText(p,async(r,ack)=>{keys.push(r.key);await ack()},f.env);assert.notEqual(keys[2],keys[1]);
 await reloaded.runText(command({account:'account-b'}),async(r,ack)=>{keys.push(r.key);await ack()},f.env);
 await reloaded.runText(command({contact:'contact-b'}),async(r,ack)=>{keys.push(r.key);await ack()},f.env);assert.equal(new Set(keys.slice(2)).size,3);
});
test('two concurrent contexts: nonqueuing contact lease, other contact independent, scope revocation, bad storage',async()=>{
 const f=journalFixture(),p=command();let key,release,started;
 const entered=new Promise(resolve=>started=resolve),held=ActionController.runText(p,async r=>{key=r.key;started();await new Promise(resolve=>release=resolve);throw Error('unknown ACK')},f.env);
 const rejected=assert.rejects(held);await entered;
 assert.equal(await ActionController.runText(p,()=>assert.fail('parallel writer'),f.env),'busy');
 assert.equal(await ActionController.runText(command({contact:'other'}),async(r,ack)=>{assert.notEqual(r.key,key);await ack()},f.env),'executed');
 release();await rejected;await ActionController.runText(p,async(r,ack)=>{assert.equal(r.key,key);await ack()},f.env);
 assert.equal(await ActionController.runText(command({valid:()=>false}),()=>assert.fail(),f.env),'stale');
 assert.equal(await ActionController.runText(p,()=>assert.fail(),{...f.env,locks:null}),'unavailable');
 const bad={...f.env,storage:{getItem:()=>'{broken',setItem:()=>assert.fail()}};
 await assert.rejects(ActionController.runText(p,()=>assert.fail('corrupt journal sent'),bad));
 const quota={...f.env,storage:{getItem:()=>null,setItem:()=>{throw Error('quota')}}};
 await assert.rejects(ActionController.runText(p,()=>assert.fail('quota failure sent'),quota));
 const revoke=command({contact:'revoked',sessionValid:()=>false});
 await assert.rejects(ActionController.runText(revoke,async(r,ack)=>ack(),f.env));
 assert.equal(await ActionController.textPending(revoke.account,revoke.contact,f.env),true);
});

test('shared text/media journal, ordered manifest, stable batch and random asset IDs after reload',async()=>{
 const f=journalFixture(),images=[{sha256:'a'.repeat(64),size:10,mime:'image/png',width:10,height:10},{sha256:'b'.repeat(64),size:12,mime:'image/jpeg',width:20,height:10}],p={...command(),room:'fixture-room',images};
 let first;
 await assert.rejects(ActionController.runMedia(p,async r=>{first=r;throw Error('lost finish ACK')},f.env));
 assert.equal(await ActionController.pendingKind(p.account,p.contact,f.env),'media');
 assert.equal(await ActionController.runText(command(),()=>assert.fail('text bypassed uncertain batch'),f.env),'conflict');
 assert.equal(await ActionController.runMedia({...p,images:[...images].reverse()},()=>assert.fail('wrong order accepted'),f.env),'conflict');
 assert.equal(await ActionController.runMedia({...p,room:'other'},()=>assert.fail('room mismatch accepted'),f.env),'conflict');
 assert.equal(await ActionController.runMedia({...p,body:'changed'},()=>assert.fail('caption mismatch accepted'),f.env),'conflict');
 const reloaded=new Function(slice('const ActionController=(()=>{','const MediaController={')+';return ActionController')();
 await reloaded.runMedia(p,async(r,ack)=>{assert.equal(r.key,first.key);assert.deepEqual(r.assetIds,first.assetIds);await ack()},f.env);
 assert.equal(await reloaded.pendingKind(p.account,p.contact,f.env),null);
 assert.equal(await reloaded.runMedia(p,()=>assert.fail('recent duplicate'),f.env),'recent');
 const raw=[...f.data.values()][0];for(const privateValue of [p.room,p.account,p.contact,p.body,images[0].sha256,images[1].sha256])assert(!raw.includes(privateValue));
 f.advance(5001);
 await reloaded.runMedia(p,async(r,ack)=>{assert.notEqual(r.key,first.key);assert(!r.assetIds.some(id=>first.assetIds.includes(id)));await ack()},f.env);
});


// E3a: isolated server shared-intent contract. No browser/runtime export or network/SQL.
// The existing owner remains responsible for durable idempotency and canonical ACK.
// Session/ACL and owner ports are injected here; production persistence is NOT proved.
function sharedIntentFixture({authorize, owner}){
 const intents=new Map();
 const deny=()=>{throw Error('denied')};
 function scope(session, target){const actor=authorize(session,target);if(!actor)deny();return actor}
 function get(session,id){const rec=intents.get(id);if(!rec||scope(session,rec.target)!==rec.actor||!rec.sessions.has(session))deny();return rec}
 function issue(session,target,kind,body,images=[]){
  const actor=scope(session,target);
  if(!['text','media'].includes(kind)||typeof body!=='string'||(kind==='text'?images.length!==0:images.length<1||images.length>8))throw Error('invalid intent');
  const manifest=structuredClone(images);
  const id=webcrypto.randomUUID();
  const rec={actor,target:structuredClone(target),kind,body,manifest,assetIds:manifest.map(()=>webcrypto.randomUUID()),sessions:new Set([session]),busy:false,ack:null};
  intents.set(id,rec);return id;
 }
 function handoff(session,id,recipientSession){const rec=get(session,id);if(scope(recipientSession,rec.target)!==rec.actor)deny();rec.sessions.add(recipientSession)}
 async function submit(session,id,body,images=[]){
  const rec=get(session,id);
  if(body!==rec.body||!((await import('node:util')).isDeepStrictEqual(images,rec.manifest)))throw Error('intent mismatch');
  get(session,id);
  if(rec.ack)return {status:'committed',ack:structuredClone(rec.ack)};
  if(rec.busy)return {status:'busy'};
  rec.busy=true;
  try{
   const ack=await owner({actor:rec.actor,target:structuredClone(rec.target),kind:rec.kind,client_id:id,body:rec.body,images:rec.manifest.map((image,i)=>({...structuredClone(image),id:rec.assetIds[i]}))});
   if(!ack||ack.message?.client_id!==id||ack.message?.conversation_id!==rec.target.room||ack.message?.sender_account_id!==rec.actor||ack.message?.body!==rec.body||typeof ack.message?.id!=='string'||!ack.message.id||!Array.isArray(ack.media)||ack.media.length!==rec.assetIds.length||!ack.media.every((m,i)=>m.id===rec.assetIds[i]&&m.message_id===ack.message.id&&m.conversation_id===rec.target.room&&m.content_hash===rec.manifest[i].sha256))throw Error('invalid ACK');
   rec.ack=structuredClone(ack);get(session,id);return {status:'committed',ack:structuredClone(ack)};
  }finally{rec.busy=false}
 }
 return {issue,handoff,submit};
}

test('E3a server shared-intent: two independent authenticated sessions, exact owner retry, no content dedup',async()=>{
 const target={contact:'contact-a',room:'room-a'},sessions=new Map([['A','actor'],['B','actor'],['C','other']]),canonical=new Map(),calls=[];
 const authorize=(session,t)=>t.contact===target.contact&&t.room===target.room?sessions.get(session):null;
 let lose=true,entered,unblock;const started=new Promise(r=>entered=r);
 // Stand-in for existing v0_admin_send_text and media-owner prepare/finish.
 // The only simulated writer uses the immutable client_id as its canonical key.
 const owner=async c=>{
  calls.push(structuredClone(c));
  if(!canonical.has(c.client_id)){
   const message={id:webcrypto.randomUUID(),client_id:c.client_id,conversation_id:c.target.room,sender_account_id:c.actor,body:c.body};
   canonical.set(c.client_id,{message,media:c.images.map(x=>({id:x.id,message_id:message.id,conversation_id:c.target.room,content_hash:x.sha256}))});
  }
  if(lose){lose=false;entered();await new Promise(r=>unblock=r);throw Error('lost owner ACK')}
  return structuredClone(canonical.get(c.client_id));
 };
 const f=sharedIntentFixture({authorize,owner});
 const body='caption fixture',images=[{sha256:'a'.repeat(64),size:10,mime:'image/png',width:2,height:5},{sha256:'b'.repeat(64),size:12,mime:'image/png',width:3,height:4}];
 const id=f.issue('A',target,'media',body,images);
 await assert.rejects(f.submit('B',id,body,images),/denied/);
 assert.throws(()=>f.handoff('A',id,'C'),/denied/);f.handoff('A',id,'B');
 await assert.rejects(f.submit('B',id,'changed',images),/mismatch/);
 await assert.rejects(f.submit('B',id,body,[...images].reverse()),/mismatch/);
 const lost=assert.rejects(f.submit('A',id,body,images),/lost owner ACK/);
 await started;assert.deepEqual(await f.submit('B',id,body,images),{status:'busy'});
 unblock();await lost;
 const b=await f.submit('B',id,body,images),a=await f.submit('A',id,body,images);
 assert.deepEqual(a,b);assert.equal(canonical.size,1);assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
 sessions.delete('B');await assert.rejects(f.submit('B',id,body,images),/denied/);
 const text=f.issue('A',target,'text','same text'),text2=f.issue('A',target,'text','same text');
 assert.notEqual(text,text2);await f.submit('A',text,'same text');await f.submit('A',text2,'same text');
 assert.equal(canonical.size,3);
});

test('E3a shared-intent rejects foreign room and malformed owner ACK; retry preserves key',async()=>{
 const target={contact:'a',room:'r'},calls=[];let invalid=true;
 const f=sharedIntentFixture({authorize:(s,t)=>s==='A'&&t.contact==='a'&&t.room==='r'?'admin':null,owner:async c=>{
  calls.push(c.client_id);return {message:{id:'canonical',client_id:invalid?'wrong':c.client_id,conversation_id:'r',sender_account_id:'admin',body:c.body},media:[]}
 }});
 assert.throws(()=>f.issue('A',{contact:'a',room:'foreign'},'text','x'),/denied/);
 const id=f.issue('A',target,'text','x');await assert.rejects(f.submit('A',id,'x'),/invalid ACK/);
 invalid=false;assert.equal((await f.submit('A',id,'x')).status,'committed');assert.deepEqual(calls,[id,id]);
});
