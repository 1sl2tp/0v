// Target only the newly integrated composer owners, not the accepted admission suite.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const file=process.argv[2],src=readFileSync(file,"utf8");
const begin=src.indexOf('try{\n assert.equal(counts(),"0,0,0");'),end=src.lastIndexOf('}finally{globalThis.fetch=actualFetch}');
assert(begin>0&&end>begin);
const test=`
 // These are separate client contexts with separate journals/locks and independently
 // signed AAL2 tokens. DOM/Web Locks are fixture adapters; not native browser evidence.
 const {buildComposerSource}=await import("./composer-source.mjs");
 const {readFileSync}=await import("node:fs");
 const extracted=buildComposerSource(readFileSync(process.env.COMPOSER_SOURCE));
 function makeDevice(token,storage,caption=prep.body){
  const values=new Map(),localStorage=storage||{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
  const locked=new Set(),locks={async request(k,opts,cb){if(typeof opts==='function'){cb=opts;opts={}}if(locked.has(k)){if(opts.ifAvailable)return cb(null);throw Error('unexpected_fixture_lock_contention')}locked.add(k);try{return await cb({name:k})}finally{locked.delete(k)}}};
  const fixtureEnvironment={storage:localStorage,locks,crypto:globalThis.crypto,now:Date.now};
  const contact={id:peer,conversationId:room,name:'Fixture customer'},scope={accountId:actor,approved:true};
  const draft={value:caption},items=images.map((x,i)=>({key:"fixture-"+i,kind:"image",mime:x.mime,width:x.width,height:x.height,blob:new Blob([bytes],{type:x.mime})}));
  const calls=[],statuses=[];let lostHandoff=false;
  const fetch=async(url,init)=>{
   assert.equal(new URL(url).origin,base);
   assert.equal(init.headers.Authorization,"Bearer "+token,"original independently signed bearer");
   if(url.startsWith(base+"/storage/v1/object/v21-media/")){
    const path=url.split("/v21-media/")[1];calls.push("upload");
    assert.equal(init.headers["x-upsert"],"false");
    if(store.has(path))return reply(409,{});
    const data=new Uint8Array(await init.body.arrayBuffer());store.set(path,data);
    sql("insert into storage.objects(id,bucket_id,name,owner_id,version,metadata) values("+[randomUUID(),"v21-media",path,user,randomUUID(),JSON.stringify({mimetype:init.body.type,size:data.length})].map(q).join(",")+")");
    return reply(200,{});
   }
   const route=url.split("/").at(-1);calls.push(route);
   const response=await handler(new Request(url,{method:init.method,headers:{...init.headers,Origin:origin},body:init.body}));
   if(route==='handoff'&&lostHandoff&&response.ok){lostHandoff=false;return reply(503,{})}
   return response;
  };
  const envAnchor="const env=()=>({storage:globalThis.localStorage,locks:globalThis.navigator?.locks,crypto:globalThis.crypto,now:Date.now});";
  assert.equal(extracted.action.split(envAnchor).length,2);
  const action=extracted.action.replace(envAnchor,"const env=()=>fixtureEnvironment;");
  const create=new Function("fixtureEnvironment","scope","contact","draft","items","fetch","token","endpoint","statuses",action+\x60
   const rows=[contact],selected=contact.id,active=contact.id,root={dataset:{screen:'chat'}},draftOwner={session:scope,contact:selected};
   const mediaPending=new Map(),pending=new Map(),drafts=new Map();let sending=false,navigationEpoch=1,navigationPending=false,liveSyncDirty=false,choice=0;
   const location={hostname:'127.0.0.1',search:'?sharedintent=1'};
   const publicKey='fixture-public',client={auth:{getSession:async()=>({data:{session:{access_token:token}}})}};
   const DraftMedia={list:id=>id===contact.id?items:[],pending:()=>false,remove:(id,key)=>{const i=items.findIndex(x=>x.key===key);if(i>=0)items.splice(i,1)}};
   const mediaOwnerReady=()=>true,mediaItemReady=()=>true,isTextComposing=()=>false,Input={commitMessage:text=>({text})};
   const DraftIsolation={inspect:()=>({blocked:false,review:false})},ThreadBillAutoPolicy={uuid:x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x)};
   const setSendStatus=s=>statuses.push(s),updateComposer=()=>{},mediaDraftStatus=()=>'',wakeLiveSync=()=>{},loadDirectory=async()=>{},fetchLiveSnapshot=async()=>null,renderLiveSnapshot=()=>{};
   \x60+extracted.mediaRequest+extracted.composer+"\\nreturn {sendOwnerMedia,ActionController};");
  const api=create(fixtureEnvironment,scope,contact,draft,items,fetch,token,base,statuses);
  return {api,storage:localStorage,calls,statuses,draft,items,loseHandoff:()=>{lostHandoff=true}};
 }
 const countCalls=(d,route)=>d.calls.filter(x=>x===route).length;
 assert.equal(counts(),"0,0,0");
 // The first device loses the handoff response after real owner grant.
 const a=makeDevice(actual.tokenA);a.loseHandoff();
 const offer={mode:'offer',targetSession:B};
 assert.equal(await a.api.sendOwnerMedia(null,offer),undefined);
 assert.deepEqual(a.calls,['issue','handoff']);assert.equal(counts(),"0,0,0");
 // Simulate F5/new execution context using only A's metadata journal.
 const a2=makeDevice(actual.tokenA,a.storage);
 const capsule=await a2.api.sendOwnerMedia(null,offer);assert(capsule);
 assert.match(capsule.key,/^0v:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
 assert.deepEqual(a2.calls,['handoff']);assert.deepEqual(Object.keys(capsule).sort(),['assetIds','key','mode']);
 assert.equal(capsule.assetIds.length,2);assert.equal(counts(),"0,0,0");
 // Repeated offer is a journal read; no new issue/handoff, no upload.
 assert.deepEqual(await a2.api.sendOwnerMedia(null,offer),capsule);
 assert.deepEqual(a2.calls,['handoff']);
 await a2.api.sendOwnerMedia();assert.deepEqual(a2.calls,['handoff']);
 // B uses its own token and independently selected caption/images. Bad caption is denied.
 const bad=makeDevice(actual.tokenB,null,'wrong caption');await bad.api.sendOwnerMedia(null,capsule);
 assert.deepEqual(bad.calls,['prepare']);assert.equal(counts(),"0,0,0");
 const b=makeDevice(actual.tokenB);
 // Twenty immediate repeat calls must share the original synchronous UI lease.
 await Promise.all(Array.from({length:20},()=>b.api.sendOwnerMedia(null,capsule)));
 assert.deepEqual(b.calls,['prepare','upload','upload','finish']);assert.equal(counts(),"1,2,1");
 const readsBefore=reads;
 // The existing SQL test transport deliberately dropped the first finish ACK.
 const b2=makeDevice(actual.tokenB,b.storage);await b2.api.sendOwnerMedia(null,capsule);
 assert.deepEqual(b2.calls,['prepare','finish']);assert.equal(reads,readsBefore);assert.equal(counts(),"1,2,1");
 assert.equal(b2.draft.value,'');assert.equal(b2.items.length,0);
 const row=JSON.parse(sql("select row_to_json(m) from public.v21_messages m where client_id="+q(capsule.key)));
 assert.equal(row.body,prep.body);assert.equal(row.sender_account_id,actor);assert.equal(row.conversation_id,room);
 assert.deepEqual(JSON.parse(sql("select jsonb_agg(id order by sort_index) from public.v21_media_assets where message_id="+q(row.id))),capsule.assetIds);
 // Explicit transfer metadata only; journal must not contain caption or image digest.
 for(const d of [a2,b2]){const journal=d.storage.getItem('0v.action.text.v1');assert(!journal.includes(prep.body));assert(!journal.includes(images[0].sha256));assert(!journal.includes(actual.tokenA)&&!journal.includes(actual.tokenB))}
 assert.equal(countCalls(a2,'upload'),0);
 assert.equal(countCalls(a2,'finish'),0);
 console.log("COMPOSER SHARED INTENT PASS: exact ActionController + sendOwnerMedia + mediaRequest source transform, separate journals and real A/B tokens; lost handoff ACK/F5, no reissue, bad caption denied, 20 clicks one prepare/two upload/one finish, lost finish ACK/F5 zero byte retry, canonical 1/2/1. DOM/locks fixture only; staging, not production or physical E4.");
`;
writeFileSync(file,src.slice(0,begin)+"try{\n"+test+src.slice(end));
