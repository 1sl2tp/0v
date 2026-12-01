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
const token=s=>["fixture",Buffer.from(JSON.stringify({sub:user,session_id:s,role:"authenticated",aal:"aal2",is_anonymous:false,exp:Math.floor(Date.now()/1000)+600})).toString("base64url"),"fixture"].join(".");
const tokens=new Map([[token(A),A],[token(B),B]]);const bearer=s=>[...tokens].find(x=>x[1]===s)[0];
const png=new PNG({width:16,height:24});png.data.fill(123);const bytes=PNG.sync.write(png);
const images=[0,1].map(()=>({id:randomUUID(),sha256:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,mime:"image/png",width:16,height:24}));
const manifest=images.map(x=>({asset_id:x.id,sha256:x.sha256,size:x.size,mime:x.mime}));
const candidate=process.env.E6_ADMISSION_CANDIDATE==="1";
const dbOwner=process.env.E6_DB_OWNER==="1";
const fullManifest=images.map((x,i)=>({id:x.id,kind:"image",storage_key:actor+"/"+room+"/"+x.id,mime_type:x.mime,size_bytes:x.size,content_hash:x.sha256,width_px:x.width,height_px:x.height,sort_index:i}));
const path=x=>actor+"/"+room+"/"+x.id;
for(const session of [A,B])sql("insert into media_batch_fixture.membership values("+[actor,session,room].map(q).join(",")+",true)");
if(dbOwner){sql("insert into media_batch_fixture.e6_scope values("+[actor,room,randomUUID()].map(q).join(",")+",1,1)");for(const s of [A,B])sql("insert into media_batch_fixture.e6_session values("+[s,actor,user,"aal2"].map(q).join(",")+",clock_timestamp()+interval '15 minutes')");}
const rpcSQL=(p,role="e6_fixture_rpc_service")=>JSON.parse(sql("set role "+role+"; select media_batch_fixture.v21_media_owner_e6("+[p.p_action,JSON.stringify(p.p_verified_claims),p.p_room,p.p_client_id,p.p_body,p.p_manifest==null?null:JSON.stringify(p.p_manifest),p.p_proof==null?null:JSON.stringify(p.p_proof),p.p_path].map(x=>x==null?"null":q(x)).join(",")+")"));
const count=()=>["message","asset","event"].map(t=>Number(sql("select count(*) from media_batch_fixture."+t)));
const before=count();
const current=s=>sql("select allowed from media_batch_fixture.membership where actor="+q(actor)+" and room="+q(room)+" and session_id="+q(s))==="t";
const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
let loseAck=true,storageReads=0,identityRace=null;
const key="actor="+q(actor)+" and client_id="+q(client);
const loadTicket=()=>{const raw=sql("select row_to_json(t) from media_batch_fixture.e6_ticket t where "+key);return raw?JSON.parse(raw):null};
const committed=()=>sql("select id from media_batch_fixture.message where actor="+q(actor)+" and client_id="+q(client.slice(3)));
const original=globalThis.fetch;
// Recreating this transport and the handler discards all request-local state;
// durable tickets/proof are re-read from PostgreSQL on every request.
const makeTransport=()=>async(url,init)=>{
 const u=new URL(url);assert.equal(u.origin,base,"no external network");assert.equal(init.redirect,"error");
 const auth=init.headers.Authorization;
 if(u.pathname==="/auth/v1/user"){const s=tokens.get(auth?.slice(7));return s&&current(s)?reply(200,{id:user}):reply(401,{})}
 assert.equal(auth,"Bearer "+service);
 if(u.pathname.startsWith("/storage/v1/object/authenticated/v21-media/")){
  const data=objectStore.get(u.pathname.split("/v21-media/")[1]);storageReads++;if(data&&identityRace===u.pathname.split("/v21-media/")[1]){data.version="changed-"+randomUUID();if(dbOwner)sql("update media_batch_fixture.e6_object set object_version="+q(data.version)+" where storage_key="+q(identityRace));identityRace=null}return data?new Response(data.bytes):reply(404,{});
 }
 assert.equal(u.pathname,"/rest/v1/rpc/v21_media_owner_e6");
 const p=JSON.parse(init.body),s=p.p_verified_claims.session_id;
 calls.push([p.p_action,s]);
 if(dbOwner){try{const result=rpcSQL(p);if(p.p_action==="finish"&&loseAck){loseAck=false;return reply(503,{})}return reply(200,result)}catch{return reply(403,{})}}
 if(p.p_verified_claims.sub!==user||!current(s)||p.p_room!==room)return reply(403,{});
 if(p.p_action==="scope")return reply(200,{account:actor,session:s,contact:randomUUID()});
 if(p.p_client_id!==client)return reply(403,{});
 // Test-only RPC adapter. Actual PG commit enforces admission independently.
 if(p.p_action==="issue_intent"){
  try{return reply(200,{client_id:sql("select media_batch_fixture.issue_intent("+[actor,s,user,room,client.slice(3),p.p_body,JSON.stringify(p.p_manifest)].map(q).join(",")+")")})}catch{return reply(403,{})}
 }
 if(p.p_action==="handoff_intent"){
  try{return reply(200,{transferred:sql("select media_batch_fixture.handoff_intent("+[actor,s,user,p.p_manifest?.target_session,room,client.slice(3)].map(q).join(",")+")")==="t"})}catch{return reply(403,{})}
 }
 if(p.p_action==="prepare"){
  const m=p.p_manifest.map(x=>({asset_id:x.id,sha256:x.content_hash,size:x.size_bytes,mime:x.mime_type}));
  if(p.p_body!==body||JSON.stringify(m)!==JSON.stringify(manifest))return reply(403,{});
  try{return reply(200,JSON.parse(sql("select media_batch_fixture.prepare_intent_ticket("+[actor,s,user,room,client.slice(3),body,JSON.stringify(p.p_manifest)].map(q).join(",")+")")))}catch{return reply(403,{})}
 }
 const admitted=sql("select client_id from media_batch_fixture.intent_admission where actor="+q(actor)+" and client_id="+q(client)+" and holder="+q(s)+" and claimed");
 if(admitted!==client)return reply(403,{});
 const ticket=loadTicket();
 if(!ticket||ticket.session_id!==s||ticket.auth_user!==user||ticket.room!==room||(!committed()&&Date.parse(ticket.expires_at)<=Date.now()))return reply(403,{});
 if(p.p_action==="read")return reply(200,ticket);
 if(p.p_action==="identity"){
  const obj=objectStore.get(p.p_path);return obj&&ticket.manifest.some(a=>a.storage_key===p.p_path)?reply(200,{object_id:obj.id,object_version:obj.version}):reply(403,{});
 }
 assert.equal(p.p_action,"finish");
 const statements=[];
 if(p.p_proof!==null){
  assert.equal(p.p_proof.length,2);
  for(const proof of p.p_proof){const x=images.find(a=>path(a)===proof.storage_key),o=objectStore.get(proof.storage_key);
   assert(x&&o);assert.deepEqual([proof.object_id,proof.object_version,proof.content_hash,proof.size_bytes,proof.mime_type,proof.width_px,proof.height_px],[o.id,o.version,x.sha256,x.size,x.mime,x.width,x.height]);
   statements.push("insert into media_batch_fixture.verified values("+[x.id,actor,s,room,x.sha256].map(q).join(",")+","+x.size+","+q(x.mime)+","+q(o.version)+","+x.width+","+x.height+",true) on conflict do nothing");
  }
  if(ticket.proof!==null){try{assert.deepEqual(ticket.proof,p.p_proof)}catch{return reply(403,{})}}
  statements.push("update media_batch_fixture.e6_ticket set proof="+q(JSON.stringify(p.p_proof))+"::jsonb where "+key+" and proof is null");
 }
 const proof=p.p_proof??ticket.proof;
 if(!Array.isArray(proof)||proof.length!==images.length)return reply(403,{});
 const items=manifest.map((m,i)=>({...m,object_version:proof[i].object_version}));
 // All proof rows, ticket proof and existing owner commit run in ONE transaction.
 // Only the existing commit_mock writes message/asset/event.
 const event=JSON.parse(sql("begin;"+(statements.length?statements.join(";")+";":"")+"select media_batch_fixture.commit_mock("+[actor,s,room,client.slice(3),body,JSON.stringify(items)].map(q).join(",")+");commit;"));
 const canonical=JSON.parse(sql("select row_to_json(m) from media_batch_fixture.message m where id="+q(event.message_id)));
 const rows=JSON.parse(sql("select jsonb_agg(row_to_json(a) order by a.position) from media_batch_fixture.asset a where message_id="+q(event.message_id)));
 assert.deepEqual([canonical.actor,canonical.room,canonical.session_id,canonical.client_id,canonical.body],[actor,room,s,client.slice(3),body]);
 assert.deepEqual(rows.map(a=>a.asset_id),images.map(a=>a.id));
 assert.deepEqual(rows.map(a=>a.sha),images.map(a=>a.sha256));
 const ack={message:{id:canonical.id,client_id:client,body:canonical.body,conversation_id:canonical.room,sender_account_id:canonical.actor,deleted_at:null},media:rows.map((a,i)=>({id:a.asset_id,sort_index:a.position,content_hash:a.sha,message_id:canonical.id,conversation_id:room,owner_account_id:actor,storage_key:path(images[i]),kind:"image",mime_type:a.mime,size_bytes:Number(a.bytes),width_px:images[i].width,height_px:images[i].height,deleted_at:null}))};
 if(loseAck){loseAck=false;return reply(503,{})}
 return reply(200,ack);
};
try{
 globalThis.fetch=makeTransport();
 let handler=createHandler({base,service,origin});
 const restart=()=>{globalThis.fetch=makeTransport();handler=createHandler({base,service,origin})};
 const run=(s,route,data)=>handler(new Request(base+"/functions/v1/v21-media-owner-e6/"+route,{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+bearer(s),"Content-Type":"application/json"},body:JSON.stringify(data)}));
 const prep={room,client_id:client,body,images},fin={room,client_id:client};
 // Trusted staging lifecycle uses the same RPC transport and original caller
 // authentication. This is NOT an exposed production route or JWT verifier.
 const lifecycle=async(s,action,extra={})=>{
  if(candidate)return action==="issue_intent"?run(s,"issue",prep):run(s,"handoff",{...fin,target_session:extra.p_manifest.target_session});
  const auth=await globalThis.fetch(base+"/auth/v1/user",{headers:{Authorization:"Bearer "+bearer(s)},redirect:"error"});
  assert.equal(auth.status,200);const u=await auth.json();
  const claims=JSON.parse(Buffer.from(bearer(s).split(".")[1],"base64url").toString());
  assert.equal(u.id,claims.sub);assert.equal(claims.session_id,s);assert.equal(claims.aal,"aal2");
  return globalThis.fetch(base+"/rest/v1/rpc/v21_media_owner_e6",{method:"POST",redirect:"error",headers:{Authorization:"Bearer "+service},body:JSON.stringify({p_action:action,p_verified_claims:claims,p_room:room,p_client_id:client,...extra})});
 };
 if(candidate){
  assert.equal((await run(A,"issue",{...prep,images:[images[0],images[0]]})).status,400);
  assert.equal((await run(A,"handoff",{...fin,target_session:"invalid"})).status,400);
  assert.equal((await run(A,"issue",{...prep,verified_claims:{role:"service_role"}})).status,400);
 }
 assert.equal((await run(B,"prepare",prep)).status,403);
 if(dbOwner){const claim=JSON.parse(Buffer.from(bearer(A).split(".")[1],"base64url").toString());const req={p_action:"scope",p_verified_claims:claim,p_room:room};assert.throws(()=>rpcSQL(req,"e6_fixture_untrusted"));assert.throws(()=>rpcSQL({...req,p_verified_claims:{...claim,aal:"aal1"}}));assert.throws(()=>rpcSQL({...req,p_verified_claims:{...claim,exp:1}}));sql("update media_batch_fixture.e6_session set aal='aal1' where session_id="+q(A));assert.equal((await run(A,"issue",prep)).status,403);sql("update media_batch_fixture.e6_session set aal='aal2' where session_id="+q(A));}
 const issued=await lifecycle(A,"issue_intent",{p_body:body,p_manifest:fullManifest});assert.equal(issued.status,200);assert.equal((await issued.json()).client_id,client);
 const issueReplay=await lifecycle(A,"issue_intent",{p_body:body,p_manifest:fullManifest});assert.equal(issueReplay.status,dbOwner?200:403);if(dbOwner){assert.equal((await issueReplay.json()).client_id,client);assert.equal((await run(A,"issue",{...prep,body:"changed"})).status,403);assert.equal(sql("select count(*) from media_batch_fixture.intent_admission where "+key),"1");}
 assert.equal((await run(B,"prepare",prep)).status,403);assert.equal(loadTicket(),null);
 const foreign=await lifecycle(A,"handoff_intent",{p_manifest:{target_session:randomUUID()}});assert.equal((await foreign.json()).transferred,false);
 if(dbOwner){sql("update media_batch_fixture.e6_session set aal='aal1' where session_id="+q(B));assert.equal((await (await lifecycle(A,"handoff_intent",{p_manifest:{target_session:B}})).json()).transferred,false);sql("update media_batch_fixture.e6_session set aal='aal2' where session_id="+q(B));}
 const grant=await lifecycle(A,"handoff_intent",{p_manifest:{target_session:B}});assert.equal((await grant.json()).transferred,true);
 if(dbOwner){const replay=await lifecycle(A,"handoff_intent",{p_manifest:{target_session:B}});assert.equal((await replay.json()).transferred,true);assert.equal((await run(A,"issue",prep)).status,403);assert.equal(loadTicket(),null);}
 assert.equal((await run(A,"prepare",prep)).status,403);assert.deepEqual(count(),before);
 // Expired or changed full manifest must not consume the unclaimed admission.
 sql("update media_batch_fixture.intent_admission set issue_expires_at=clock_timestamp()-interval '1 second' where "+key);
 assert.equal((await run(B,"prepare",prep)).status,403);assert.equal(loadTicket(),null);
 sql("update media_batch_fixture.intent_admission set issue_expires_at=clock_timestamp()+interval '15 minutes' where "+key);
 assert.equal((await run(B,"prepare",{...prep,images:[{...images[0],width:17},images[1]]})).status,403);assert.equal(loadTicket(),null);
 if(dbOwner){sql("update media_batch_fixture.e6_scope set contact_version=2 where actor="+q(actor));assert.equal((await run(B,"prepare",prep)).status,403);assert.equal(loadTicket(),null);sql("update media_batch_fixture.e6_scope set contact_version=1 where actor="+q(actor));}
 const response=await run(B,"prepare",prep);assert.equal(response.status,200);assert.deepEqual((await response.json()).paths,images.map(path));
 assert.equal(sql("select claimed from media_batch_fixture.intent_admission where "+key),"t");
 const late=await lifecycle(A,"handoff_intent",{p_manifest:{target_session:B}});assert.equal((await late.json()).transferred,false);
 assert.equal((await run(A,"finish",fin)).status,403);
 for(const x of images){const o={id:randomUUID(),version:"fixture-"+randomUUID(),bytes};objectStore.set(path(x),o);if(dbOwner)sql("insert into media_batch_fixture.e6_object values("+[path(x),o.id,o.version,user].map(q).join(",")+")");}
 restart();assert.equal(loadTicket().session_id,B);assert.equal(loadTicket().proof,null);
 // Bad second object must leave no message, proof or partial verification.
 const second=objectStore.get(path(images[1]));second.bytes=Buffer.from(bytes);second.bytes[second.bytes.length-1]^=1;
 assert.equal((await run(B,"finish",fin)).status,400);assert.deepEqual(count(),before);assert.equal(loadTicket().proof,null);
 second.bytes=bytes;
 identityRace=path(images[1]);assert.equal((await run(B,"finish",fin)).status,403);assert.deepEqual(count(),before);assert.equal(loadTicket().proof,null);
 sql("update media_batch_fixture.e6_ticket set expires_at=clock_timestamp()-interval '1 second' where "+key);
 assert.equal((await run(B,"finish",fin)).status,403);assert.deepEqual(count(),before);
 sql("update media_batch_fixture.e6_ticket set expires_at=clock_timestamp()+interval '15 minutes' where "+key);
 assert.equal((await run(B,"finish",fin)).status,503);assert.deepEqual(count(),before.map((n,i)=>n+[1,2,1][i]));
 const afterProof=loadTicket().proof;assert.equal(afterProof.length,2);const priorReads=storageReads;
 restart();assert.deepEqual(loadTicket().proof,afterProof);
 const retry=await run(B,"finish",fin);assert.equal(storageReads,priorReads,"verified retry must not download bytes again");assert.equal(retry.status,200);const ack=(await retry.json()).ack;
 const canonical=JSON.parse(sql("select row_to_json(m) from media_batch_fixture.message m where id="+q(ack.message.id)));
 assert.deepEqual([canonical.actor,canonical.room,canonical.session_id,canonical.client_id,canonical.body],[actor,room,B,client.slice(3),body]);
 assert.deepEqual(JSON.parse(sql("select jsonb_agg(asset_id order by position) from media_batch_fixture.asset where message_id="+q(ack.message.id))),images.map(x=>x.id));
 assert.equal((await run(A,"finish",fin)).status,403);
 assert.equal((await run(B,"prepare",{...prep,body:"wrong"})).status,403);
 if(dbOwner){sql("update media_batch_fixture.e6_scope set actor_version=2 where actor="+q(actor));assert.equal((await run(B,"finish",fin)).status,403);sql("update media_batch_fixture.e6_scope set actor_version=1 where actor="+q(actor));console.log("ACTION-ONCE E3j PG OWNER RPC PASS: service-only role, AAL2 claim + session, target session, revision fence, atomic issue/claim/ticket, durable full ACK; synthetic Auth only");}
 sql("update media_batch_fixture.membership set allowed=false where actor="+q(actor)+" and session_id="+q(B)+" and room="+q(room));
 assert.equal((await run(B,"finish",fin)).status,401);assert.deepEqual(count(),before.map((n,i)=>n+[1,2,1][i]));
 assert(calls.filter(([a,s])=>a==="finish"&&s===B).length===2);
 console.log(candidate?"ACTION-ONCE E3i CANDIDATE EDGE ROUTES PASS: original bearer, strict issue/handoff wire contract, full manifest and preclaim expiry; existing owner only":"ACTION-ONCE E3h EXACT V1 CONTROL PASS");
 console.log("ACTION-ONCE E3h OWNER LIFECYCLE PASS: trusted staging issue/handoff, atomic claim+ticket, unissued/foreign/late rejected; DURABLE E6 HANDLER PASS: persisted ticket/proof, recreated transport+handler before and after commit, corrupt-second/identity race/expiry denied, lost ACK retry zero Storage byte reads, full canonical ACK, one message/two assets/one event, revoked B denied; isolated RPC adapter only");
}finally{globalThis.fetch=original}
