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
