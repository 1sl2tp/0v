// Exact deployed E6 handler v1; isolated Auth/Storage/RPC transport; real disposable PG commit.
// No production URL, token, network call or second message writer.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID,createHash} from "node:crypto";
import {PNG} from "pngjs";
import {createHandler} from "./handler.node.mjs";
const ENV={...process.env,PGHOST:"127.0.0.1",PGPORT:"5432",PGUSER:"postgres",PGDATABASE:"forward_fixture_ci",PGPASSWORD:"fixture_only"};
for(const k of ["PGSERVICE","PGSERVICEFILE","PGHOSTADDR","PGOPTIONS"])delete ENV[k];
const sql=s=>execFileSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",s],{env:ENV,encoding:"utf8"}).trim();
const q=s=>"'"+String(s).replaceAll("'","''")+"'";
assert.equal(process.env.MEDIA_FIXTURE_CI,"1");assert.equal(sql("select current_database()"),"forward_fixture_ci");
const actor=randomUUID(),room=randomUUID(),user=randomUUID(),A=randomUUID(),B=randomUUID(),client="0v:"+randomUUID(),body="E6 isolated owner";
const origin="https://1sl2tp.github.io",base="https://e6-fixture.invalid",service="fixture-service",objectStore=new Map(),calls=[];
const token=s=>["fixture",Buffer.from(JSON.stringify({sub:user,session_id:s,role:"authenticated",aal:"aal2",exp:Math.floor(Date.now()/1000)+600})).toString("base64url"),"fixture"].join(".");
const tokens=new Map([[token(A),A],[token(B),B]]);const bearer=s=>[...tokens].find(x=>x[1]===s)[0];
const png=new PNG({width:16,height:24});png.data.fill(123);const bytes=PNG.sync.write(png);
const images=[0,1].map(()=>({id:randomUUID(),sha256:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,mime:"image/png",width:16,height:24}));
const manifest=images.map(x=>({asset_id:x.id,sha256:x.sha256,size:x.size,mime:x.mime}));
const path=x=>actor+"/"+room+"/"+x.id;
for(const session of [A,B])sql("insert into media_batch_fixture.membership values("+[actor,session,room].map(q).join(",")+",true)");
const count=()=>["message","asset","event"].map(t=>Number(sql("select count(*) from media_batch_fixture."+t)));
const before=count();
sql("insert into media_batch_fixture.intent_admission(actor,room,client_id,binding,issuer,holder,claimed,body,manifest) values("+[actor,room,client,"fixture-binding",A,A].map(q).join(",")+",false,"+q(body)+","+q(JSON.stringify(manifest))+"::jsonb)");
assert.equal(sql("update media_batch_fixture.intent_admission set holder="+q(B)+" where actor="+q(actor)+" and client_id="+q(client)+" and holder="+q(A)+" and not claimed returning client_id"),client);
assert.equal(sql("update media_batch_fixture.intent_admission set claimed=true where actor="+q(actor)+" and client_id="+q(client)+" and holder="+q(B)+" returning client_id"),client);
const current=s=>sql("select allowed from media_batch_fixture.membership where actor="+q(actor)+" and room="+q(room)+" and session_id="+q(s))==="t";
const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
let ticket=null,loseAck=true;
const original=globalThis.fetch;
globalThis.fetch=async(url,init)=>{
 const u=new URL(url);assert.equal(u.origin,base,"no external network");assert.equal(init.redirect,"error");
 const auth=init.headers.Authorization;
 if(u.pathname==="/auth/v1/user"){const s=tokens.get(auth?.slice(7));return s&&current(s)?reply(200,{id:user}):reply(401,{})}
 assert.equal(auth,"Bearer "+service);
 if(u.pathname.startsWith("/storage/v1/object/authenticated/v21-media/")){
  const data=objectStore.get(u.pathname.split("/v21-media/")[1]);return data?new Response(data.bytes):reply(404,{});
 }
 assert.equal(u.pathname,"/rest/v1/rpc/v21_media_owner_e6");
 const p=JSON.parse(init.body),s=p.p_verified_claims.session_id;
 calls.push([p.p_action,s]);if(p.p_verified_claims.sub!==user||!current(s)||p.p_room!==room)return reply(403,{});
 if(p.p_action==="scope")return reply(200,{account:actor,session:s,contact:randomUUID()});
 if(p.p_client_id!==client)return reply(403,{});
 // Test-only RPC adapter. Actual PG commit enforces admission independently.
 const admitted=sql("select client_id from media_batch_fixture.intent_admission where actor="+q(actor)+" and client_id="+q(client)+" and holder="+q(s)+" and claimed");
 if(admitted!==client)return reply(403,{});
 if(p.p_action==="prepare"){
  const m=p.p_manifest.map(x=>({asset_id:x.id,sha256:x.content_hash,size:x.size_bytes,mime:x.mime_type}));
  if(p.p_body!==body||JSON.stringify(m)!==JSON.stringify(manifest))return reply(403,{});
  if(ticket){assert.deepEqual(ticket.manifest,p.p_manifest);assert.equal(ticket.session,s)}
  else ticket={actor,room,client_id:client,session:s,manifest:p.p_manifest,proof:null};
  return reply(200,{state:ticket.proof?"committed":"pending"});
 }
 if(!ticket||ticket.session!==s)return reply(403,{});
 if(p.p_action==="read")return reply(200,ticket);
 if(p.p_action==="identity"){
  const obj=objectStore.get(p.p_path);return obj?reply(200,{object_id:obj.id,object_version:obj.version}):reply(403,{});
 }
 assert.equal(p.p_action,"finish");
 if(p.p_proof!==null){
  assert.equal(p.p_proof.length,2);
  for(const proof of p.p_proof){const x=images.find(a=>path(a)===proof.storage_key),o=objectStore.get(proof.storage_key);
   assert(x&&o);assert.deepEqual([proof.object_id,proof.object_version,proof.content_hash,proof.size_bytes,proof.mime_type,proof.width_px,proof.height_px],[o.id,o.version,x.sha256,x.size,x.mime,x.width,x.height]);
   sql("insert into media_batch_fixture.verified values("+[x.id,actor,s,room,x.sha256].map(q).join(",")+","+x.size+","+q(x.mime)+","+q(o.version)+","+x.width+","+x.height+",true) on conflict do nothing");
  }
  ticket.proof=p.p_proof;
 }
 const items=manifest.map((m,i)=>({...m,object_version:objectStore.get(path(images[i])).version}));
 const event=JSON.parse(sql("select media_batch_fixture.commit_mock("+[actor,s,room,client.slice(3),body,JSON.stringify(items)].map(q).join(",")+")"));
 const ack={message:{id:event.message_id,client_id:client,body:event.body,conversation_id:event.room,sender_account_id:event.account},media:event.assets.map(x=>({id:x.asset_id,sort_index:x.position,content_hash:x.sha256,message_id:event.message_id}))};
 if(loseAck){loseAck=false;return reply(503,{})}
 return reply(200,ack);
};
try{
 const handler=createHandler({base,service,origin});
 const run=(s,route,data)=>handler(new Request(base+"/functions/v1/v21-media-owner-e6/"+route,{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+bearer(s),"Content-Type":"application/json"},body:JSON.stringify(data)}));
 const prep={room,client_id:client,body,images},fin={room,client_id:client};
 assert.equal((await run(A,"prepare",prep)).status,403);assert.deepEqual(count(),before);
 const response=await run(B,"prepare",prep);assert.equal(response.status,200);assert.deepEqual((await response.json()).paths,images.map(path));
 assert.equal((await run(A,"finish",fin)).status,403);
 for(const x of images)objectStore.set(path(x),{id:randomUUID(),version:"fixture-"+randomUUID(),bytes});
 assert.equal((await run(B,"finish",fin)).status,503);assert.deepEqual(count(),before.map((n,i)=>n+[1,2,1][i]));
 const retry=await run(B,"finish",fin);assert.equal(retry.status,200);const ack=(await retry.json()).ack;
 const canonical=JSON.parse(sql("select row_to_json(m) from media_batch_fixture.message m where id="+q(ack.message.id)));
 assert.deepEqual([canonical.actor,canonical.room,canonical.session_id,canonical.client_id,canonical.body],[actor,room,B,client.slice(3),body]);
 assert.deepEqual(JSON.parse(sql("select jsonb_agg(asset_id order by position) from media_batch_fixture.asset where message_id="+q(ack.message.id))),images.map(x=>x.id));
 assert.equal((await run(A,"finish",fin)).status,403);
 assert.equal((await run(B,"prepare",{...prep,body:"wrong"})).status,403);
 sql("update media_batch_fixture.membership set allowed=false where actor="+q(actor)+" and session_id="+q(B)+" and room="+q(room));
 assert.equal((await run(B,"finish",fin)).status,401);assert.deepEqual(count(),before.map((n,i)=>n+[1,2,1][i]));
 assert(calls.filter(([a,s])=>a==="finish"&&s===B).length===2);
 console.log("ACTION-ONCE E3f EXACT E6 HANDLER PASS: independent synthetic JWTs, pre-ticket grant B, A denied, real PNG verification, lost ACK/retry, existing PG writer one message/two assets/one event, revoke denied; isolated RPC adapter, no production calls");
}finally{globalThis.fetch=original}
