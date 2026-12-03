'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{webcrypto}=require('node:crypto');
const html=fs.readFileSync('index.html','utf8');
const actionPolicy=html.slice(html.indexOf('const ActionController=(()=>{'),html.indexOf('const MediaController={'));
const gate=html.slice(html.indexOf(' const mediaPending=new Map();'),html.indexOf(' livePickerContext=()=>scope&&selected?scope:null;'));
const policy=html.slice(html.indexOf('const DraftIsolation=(()=>{'),html.indexOf('/* INPUT-UNIFIED-01a:'));
const impl=html.slice(html.indexOf(' // MEDIA-SEND-01 E6 — use the authenticated official owner;'),html.indexOf(' async function signout(){'));
assert(gate.includes('mediaOwnerReady')&&impl.includes('async function sendOwnerMedia'));
const account='10000000-0000-4000-8000-000000000001',room='20000000-0000-4000-8000-000000000001',message='30000000-0000-4000-8000-000000000001',peer='40000000-0000-4000-8000-000000000001';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function journalFixture(){
 const data=new Map(),held=new Set(),waiters=new Map();
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 const locks={async request(key,options,fn){
  while(held.has(key)){if(options.ifAvailable)return fn(null);await new Promise(resolve=>{const q=waiters.get(key)||[];q.push(resolve);waiters.set(key,q)})}
  held.add(key);try{return await fn({name:key})}finally{held.delete(key);const q=waiters.get(key)||[];waiters.delete(key);q.forEach(resolve=>resolve())}
 }};
 return {data,storage,locks};
}
function fixture(n=1,fail=''){
 const journal=journalFixture();
 const state={draft:{value:'test image'},items:Array.from({length:n},(_,i)=>({key:i+1,kind:'image',mime:'image/png',width:10,height:10,blob:new Blob([new Uint8Array([i,1,2])],{type:'image/png'})})),requests:[],stored:new Map(),ticket:null,ack:null,commits:0,finishAttempts:0,status:'',revoked:false,wakes:0,refresh:0};
 const mocks={
  crypto:webcrypto,location:{origin:'https://1sl2tp.github.io'},ThreadBillAutoPolicy:{uuid},
  DraftMedia:{list:()=>state.items,pending:()=>false,remove:(id,key)=>{state.items=state.items.filter(x=>x.key!==key)}},
  Input:{commitMessage:x=>({text:x.trim()})},
  client:{auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}},
  fetch:async(url,opt)=>{
   assert.equal(opt.headers.Authorization,'Bearer fixture');assert.equal(opt.method,'POST');assert.equal(opt.redirect,'error');
   const response=(code,payload)=>new Response(JSON.stringify(payload),{status:code});
   if(url.includes('/storage/v1/object/')){
    const path=url.split('/v21-media/')[1];assert.equal(opt.headers['x-upsert'],'false');state.requests.push({type:'upload',path});
    if(state.stored.has(path))return response(409,{error:'Duplicate'});
    state.stored.set(path,opt.body);
    if(fail==='upload'&&!state.uploadLost){state.uploadLost=true;throw Error('lost upload ACK')}
    return response(200,{});
   }
   const action=url.split('/').at(-1),body=JSON.parse(opt.body);state.requests.push({type:action,body});assert.equal(body.room,room);assert(!('proof'in body));
   if(action==='prepare'){
    assert.deepEqual(Object.keys(body),['room','client_id','body','images']);
    state.ticket??=body;assert.deepEqual(state.ticket,body);
    if(state.holdPrepare){state.holdPrepare=false;await new Promise(resolve=>state.releasePrepare=resolve)}
    const paths=body.images.map(x=>account+'/'+room+'/'+x.id);
    if(fail==='path')paths[0]=peer+'/'+room+'/'+body.images[0].id;
    if(fail==='revoke'){state.revoke();}
    return response(200,{ok:true,state:state.ack?'committed':'pending',paths});
   }
   assert.equal(action,'finish');assert.deepEqual(Object.keys(body),['room','client_id']);assert.equal(body.client_id,state.ticket.client_id);state.finishAttempts++;
   for(const x of state.ticket.images){const path=account+'/'+room+'/'+x.id;assert(state.stored.has(path));}
   if(!state.ack){state.commits++;state.ack={message:{id:message,conversation_id:room,sender_account_id:account,client_id:body.client_id,body:state.ticket.body},media:state.ticket.images.map((x,i)=>({id:x.id,message_id:message,conversation_id:room,owner_account_id:account,storage_key:account+'/'+room+'/'+x.id,kind:'image',content_hash:x.sha256,size_bytes:x.size,mime_type:x.mime,width_px:x.width,height_px:x.height,sort_index:i,deleted_at:null}))}}
   if(fail==='finish'&&state.finishAttempts===1)return response(503,{ok:false});
   if(fail==='ack'&&state.finishAttempts===1)return response(200,{ok:true,ack:{...state.ack,media:state.ack.media.map(x=>({...x,content_hash:'invalid'}))}});
   return response(200,{ok:true,ack:state.ack});
  }
 };
 const factory=new Function('state','mocks','account','room','peer','journal','assert',String.raw`
 const {crypto,location,ThreadBillAutoPolicy,DraftMedia,Input,client,fetch}=mocks;
 const globalThis={crypto,localStorage:journal.storage,navigator:{locks:journal.locks}};
 const endpoint='https://fixture.invalid',publicKey='fixture-key',standaloneBills=false,root={dataset:{screen:'chat'}},draft=state.draft,drafts=new Map(),pending=new Map();
 let scope={approved:true,accountId:account},rows=[{id:peer,conversationId:room,name:'Khách mẫu'}],selected=peer,active=peer,navigationEpoch=1,navigationPending=false,sending=false,choice=1,liveSyncDirty=false,liveCanSend;
 let draftOwner={session:scope,contact:peer};
 const View={text:()=>({style:{}})},Popup={open:review=>{state.review=review},close:d=>d.callback()};
 const Button={create:({text,onClick})=>({text,disabled:false,click:onClick})},document={createTextNode:text=>text},sendStatus={append:(space,button)=>{if(button.text==='Bỏ lệnh cũ')state.discard=button;else state.recovery=button}};
 const rpc=async(name,args)=>{state.reads=(state.reads||0)+1;assert.equal(args.p_conversation_id,room);if(name==='v0_admin_read'){assert.equal(args.p_kind,'thread');return {account_id:account,messages:state.ack?[state.ack.message]:[]}}if(name==='v0_admin_media')return {account_id:account,assets:state.ack?.media||[]};assert.fail('unexpected RPC '+name)};
 state.confirm=()=>{const review=state.review;state.review=null;review.actions[0].onClick({addEventListener:(event,cb)=>state.closeCallback=cb,callback:()=>state.closeCallback()})};
 state.cancel=()=>{state.review=null};
 state.switchEpoch=()=>{navigationEpoch++};
 state.wrongOwner=()=>{draftOwner={session:scope,contact:'foreign'}};
 state.rememberForeign=body=>DraftIsolation.remember('foreign-room',body);
 const isTextComposing=()=>false,updateComposer=()=>{},setSendStatus=x=>{state.status=x;state.recovery=null;state.discard=null},loadDirectory=async()=>{state.refresh++},fetchLiveSnapshot=async()=>({}),renderLiveSnapshot=()=>{},wakeLiveSync=()=>{state.wakes++};
 state.revoke=()=>{scope=null;rows=[];mediaPending.clear()};
 `+actionPolicy+policy+gate+impl+';return {send:sendOwnerMedia,can:liveCanSend,pending:mediaPending,status:mediaDraftStatus};');
 const reopen=()=>factory(state,mocks,account,room,peer,journal,assert);const api=reopen();return {state,journal,reopen,...api};
}
test('actual runtime 1–8 ordered media and full canonical ACK',async()=>{for(let n=1;n<=8;n++){const f=fixture(n);assert(f.can());await f.send();assert.equal(f.state.commits,1);assert.equal(f.state.items.length,0);assert.equal(f.state.draft.value,'');assert.equal(f.pending.size,0);assert.equal(f.state.wakes,1);assert.equal(f.state.requests.filter(x=>x.type==='upload').length,n);assert.equal(f.state.status,'')}});
for(const fail of ['upload','finish','ack'])test('actual runtime same-key recovery: '+fail,async()=>{const f=fixture(8,fail);await f.send();assert.equal(f.pending.size,1);assert.equal(f.state.items.length,8);assert(f.can());const before=f.state.ticket.client_id;await f.send();assert.equal(f.state.ticket.client_id,before);assert.equal(f.state.commits,1);assert.equal(f.pending.size,0);assert.equal(f.state.items.length,0)});
test('reject mismatched paths before any upload',async()=>{const f=fixture(1,'path');await f.send();assert.equal(f.state.stored.size,0);assert.equal(f.state.commits,0);assert.equal(f.state.items.length,1)});
test('revocation during prepare stops transfer',async()=>{const f=fixture(1,'revoke');await f.send();assert.equal(f.state.stored.size,0);assert.equal(f.state.commits,0);assert.equal(f.pending.size,0)});
test('invalid mime/size/dimensions fail closed',async()=>{const f=fixture();f.state.items[0].width=4097;assert(!f.can());await f.send();assert.equal(f.state.requests.length,0)});

const debt='Đối chiếu công nợ · ngày mẫu\nTổng đã phát sinh: 100\nCông nợ còn lại: 20',notice='THÔNG BÁO GIÁ DẦU ĂN\nMua từ 30 thùng';
const settle=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5))}assert.fail('caption confirmation did not settle')};
test('caption mixed or known foreign is blocked before prepare/upload',async()=>{for(const body of [debt+'\n'+notice,debt]){const f=fixture();if(body===debt)f.state.rememberForeign(debt);f.state.draft.value=body;await f.send();assert.match(f.state.status,/Đã chặn gửi/);assert.equal(f.state.requests.length,0);assert.equal(f.pending.size,0);assert.equal(f.state.items.length,1)}});
test('caption wrong draft owner cannot prepare',async()=>{const f=fixture();f.state.wrongOwner();await f.send();assert.match(f.state.status,/Bản nháp chưa xác nhận/);assert.equal(f.state.requests.length,0)});
test('caption review: cancel, changed body, changed epoch and changed attachments cannot send',async()=>{for(const change of [f=>f.state.cancel(),f=>{f.state.draft.value+=' đổi';f.state.confirm()},f=>{f.state.switchEpoch();f.state.confirm()},f=>{f.state.items[0]={...f.state.items[0],key:99};f.state.confirm()}]){const f=fixture();f.state.draft.value=debt;await f.send();assert(f.state.review);assert.equal(f.state.requests.length,0);change(f);await new Promise(r=>setImmediate(r));assert.equal(f.state.requests.length,0)}});
test('caption exact confirmation and retry preserve approved body, items and key',async()=>{const f=fixture(2,'finish');f.state.draft.value=debt;await f.send();assert(f.state.review);assert.equal(f.state.requests.length,0);f.state.confirm();await settle(()=>f.state.status.includes('Chưa xác nhận gửi ảnh'));const id=f.state.ticket.client_id;assert.equal(f.state.ticket.body,debt);f.state.draft.value='caption khác';const count=f.state.requests.length;await f.send();assert.equal(f.state.requests.length,count);f.state.draft.value=debt;await f.send();assert(f.state.review);f.state.confirm();await settle(()=>f.pending.size===0);assert.equal(f.state.ticket.client_id,id);assert.equal(f.state.commits,1);assert.equal(f.state.items.length,0)});
test('5191-character media caption cannot auto-send; empty caption remains permitted',async()=>{const f=fixture();f.state.draft.value='x'.repeat(5191);await f.send();assert(f.state.review);assert.equal(f.state.requests.length,0);f.state.cancel();f.state.draft.value='';await f.send();assert.equal(f.state.commits,1)});

for(const fail of ['upload','finish','ack'])test('reload runtime with exact media reselected, durable batch + asset IDs: '+fail,async()=>{
 const f=fixture(3,fail);await f.send();assert.equal(f.pending.size,1);
 const ticket=structuredClone(f.state.ticket),count=f.state.requests.length;
 // New controller/RAM state; the journal and synthetic server survive independently.
 f.state.items=f.state.items.map((x,i)=>({...x,key:100+i}));
 const next=f.reopen();assert.equal(next.pending.size,0);
 const body=f.state.draft.value;f.state.draft.value='changed caption';await next.send();assert.equal(f.state.requests.length,count);assert.match(f.state.status,/Ảnh trước chưa xác nhận/);assert.equal(f.state.recovery?.text,'Kiểm tra lệnh trước');
 f.state.draft.value=body;f.state.items.reverse();await next.send();assert.equal(f.state.requests.length,count);
 f.state.items.reverse();await next.send();
 assert.deepEqual(f.state.ticket,ticket);assert.equal(f.state.commits,1);assert.equal(next.pending.size,0);assert.equal(f.state.items.length,0);
 const raw=[...f.journal.data.values()][0];for(const val of [body,account,room,peer,...ticket.images.map(x=>x.sha256)])assert(!raw.includes(val));
});
test('two runtime instances cannot prepare the same in-flight batch twice',async()=>{
 const f=fixture(2,'finish');f.state.holdPrepare=true;
 const flight=f.send();await settle(()=>typeof f.state.releasePrepare==='function');const before=f.state.requests.length;
 const other=f.reopen();await other.send();assert.equal(f.state.requests.length,before);assert.match(f.state.status,/đang được xử lý ở phiên khác/);
 f.state.releasePrepare();await flight;assert.equal(f.state.commits,1);const ticket=structuredClone(f.state.ticket);
 await other.send();assert.deepEqual(f.state.ticket,ticket);assert.equal(f.state.commits,1);assert.equal(f.state.items.length,0);
});

test('MEDIA-RECOVERY-01: remove failed media draft and preserve new caption; read-only positive ACK frees lock',async()=>{
 const f=fixture(2,'finish');await f.send();assert.equal(f.pending.size,1);assert.equal(f.state.commits,1);
 f.state.items=[];f.state.draft.value='tin mới giữ nguyên';assert(!f.can(),'new text is not a retry of removed media');const before=f.state.requests.length;
 await f.send();assert.equal(f.state.requests.length,before);assert.equal(f.state.recovery?.text,'Kiểm tra lệnh trước');
 f.state.recovery.click();await settle(()=>f.state.status.includes('Đã đối chiếu lệnh trước'));
 assert.equal(f.state.requests.length,before);assert.equal(f.state.commits,1);assert.equal(f.pending.size,0);assert.equal(f.state.draft.value,'tin mới giữ nguyên');assert.equal(f.state.reads,2);assert(f.can(),'canonical proof unlocks the newer text draft');
});
test('MEDIA-RECOVERY-01: absent canonical proof cannot cancel uncertain upload into a fresh command',async()=>{
 const f=fixture(1,'upload');await f.send();assert.equal(f.state.commits,0);
 f.state.items=[];f.state.draft.value='tin mới';assert(!f.can());const before=f.state.requests.length;
 await f.send();assert(f.state.recovery);f.state.recovery.click();await settle(()=>f.state.status.includes('Chưa có bằng chứng'));
 assert.equal(f.pending.size,1);assert.equal(f.state.requests.length,before);assert.equal(f.state.draft.value,'tin mới');assert.equal(f.state.reads,2);assert(!f.can(),'unknown ACK stays held');
});

 test('UI-UNIFY-ROOT-01: journal missing is not proof of a RAM pending command being cancelled',async()=>{
 const f=fixture(1,'upload');await f.send();assert.equal(f.pending.size,1);f.state.items=[];f.state.draft.value='tin mới';f.journal.data.clear();const before=f.state.requests.length;await f.send();assert(f.state.recovery);f.state.recovery.click();await settle(()=>f.state.status.includes('Chưa có bằng chứng'));assert.equal(f.pending.size,1);assert.equal(f.state.requests.length,before);assert.equal(f.state.draft.value,'tin mới');assert(!f.can());
 });

test('MEDIA-DRAFT-RECOVERY-02 explicit abandon keeps new draft, does not retry or falsely ACK old upload',async()=>{
 const f=fixture(1,'upload');await f.send();const key=f.state.ticket.client_id;assert.equal(f.pending.size,1);
 f.state.items=[];f.state.draft.value='tin mới';const before=f.state.requests.length;await f.send();
 await settle(()=>f.state.discard&&!f.state.discard.disabled);f.state.discard.click();
 await settle(()=>f.state.status.includes('Đã bỏ lệnh cũ'));
 assert.equal(f.pending.size,0);assert.equal(f.state.requests.length,before);assert.equal(f.state.draft.value,'tin mới');assert(f.can());assert.equal(f.state.commits,0);
 const records=JSON.parse([...f.journal.data.values()][0]);const retired=Object.values(records).find(r=>r.key===key);assert(retired.retiredScope);assert.equal(retired.ackAt,null);
});
