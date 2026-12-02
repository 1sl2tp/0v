// E3k: separate PostgreSQL connections against the single fixture RPC.
// No Supabase network, production resources, or message writer.
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
const env={...process.env,PGHOST:"127.0.0.1",PGPORT:"5432",PGUSER:"postgres",PGDATABASE:"forward_fixture_ci",PGPASSWORD:"fixture_only"};
for(const k of ["PGSERVICE","PGSERVICEFILE","PGHOSTADDR","PGOPTIONS"])delete env[k];
const args=["-X","-qAt","-v","ON_ERROR_STOP=1"];
const sql=s=>execFileSync("psql",[...args,"-c",s],{env,encoding:"utf8",timeout:10000}).trim();
const q=s=>"'"+String(s).replaceAll("'","''")+"'";
assert.equal(process.env.MEDIA_FIXTURE_CI,"1");assert.equal(sql("select current_database()"),"forward_fixture_ci");
const actor=randomUUID(),user=randomUUID(),room=randomUUID(),A=randomUUID(),B=randomUUID(),body="isolated owner race";
sql("insert into media_batch_fixture.e6_scope values("+[actor,room,randomUUID()].map(q).join(",")+",1,1)");
for(const s of [A,B]){sql("insert into media_batch_fixture.e6_session values("+[s,actor,user,"aal2"].map(q).join(",")+",clock_timestamp()+interval '15 minutes')");sql("insert into media_batch_fixture.membership values("+[actor,s,room].map(q).join(",")+",true)")}
const id=randomUUID(),manifest=[{id,kind:"image",storage_key:actor+"/"+room+"/"+id,mime_type:"image/png",size_bytes:100,content_hash:"a".repeat(64),width_px:16,height_px:24,sort_index:0}];
const claims=(session,exp=Math.floor(Date.now()/1000)+600)=>({sub:user,session_id:session,role:"authenticated",aal:"aal2",is_anonymous:false,exp});
const query=(action,session,client,{caption=null,items=null,exp}={})=>"select media_batch_fixture.v21_media_owner_e6("+[action,JSON.stringify(claims(session,exp)),room,client,caption,items===null?null:JSON.stringify(items),null,null].map(x=>x===null?"null":q(x)).join(",")+")";
const call=(...args)=>JSON.parse(sql("set role e6_fixture_rpc_service;"+query(...args)));
const issue=k=>call("issue_intent",A,k,{caption:body,items:manifest});
const prep=(session,k)=>query("prepare",session,k,{caption:body,items:manifest});
const handoff=k=>query("handoff_intent",A,k,{items:{target_session:B}});
const admission=k=>"actor="+q(actor)+" and client_id="+q(k);
const state=k=>JSON.parse(sql("select jsonb_build_object('claimed',claimed,'holder',holder,'tickets',(select count(*) from media_batch_fixture.e6_ticket where "+admission(k)+")) from media_batch_fixture.intent_admission where "+admission(k)));
const counts=()=>sql("select (select count(*) from media_batch_fixture.message)||':'||(select count(*) from media_batch_fixture.asset)||':'||(select count(*) from media_batch_fixture.event)");
const baseline=counts();
const proc=(app,commands)=>{const p=spawn("psql",args,{env:{...env,PGAPPNAME:app},stdio:["pipe","pipe","pipe"]});let out="",err="";p.stdout.setEncoding("utf8");p.stderr.setEncoding("utf8");p.stdout.on("data",x=>out+=x);p.stderr.on("data",x=>err+=x);const done=new Promise((resolve,reject)=>{p.on("error",reject);p.on("close",code=>resolve({code,out,err}))});p.stdin.on("error",()=>{});p.stdin.write(commands+";\n");return {p,done,out:()=>out}};
const until=async(fn,why)=>{const end=Date.now()+8000;while(Date.now()<end){if(fn())return;await sleep(30)}throw Error(why)};
const collide=async(first,second,{waitExpiry=false,lockKey=null}={})=>{
 const name="e6wait-"+randomUUID();const holder=proc("e6hold-"+randomUUID(),"begin; set local role e6_fixture_rpc_service; "+first+"; select 'LOCK_HELD'");
 let waiter;
 try{
  await until(()=>holder.out().includes("LOCK_HELD"),"holder never acquired lock");
  waiter=proc(name,"set role e6_fixture_rpc_service;"+second);waiter.p.stdin.end();
  await until(()=>sql("select exists(select 1 from pg_stat_activity where application_name="+q(name)+" and wait_event_type='Lock' and wait_event='advisory')")==="t","second connection never waited on owner lock");
  if(waitExpiry)await sleep(2200);
  holder.p.stdin.end("commit;\n");const a=await holder.done,b=await waiter.done;assert.equal(a.code,0,a.err);return b;
 }finally{if(holder.p.exitCode===null)holder.p.kill();if(waiter&&waiter.p.exitCode===null)waiter.p.kill()}
};
let k="0v:"+randomUUID();issue(k);
let b=await collide(prep(A,k),handoff(k));assert.equal(b.code,0,b.err);assert.deepEqual(JSON.parse(b.out),{transferred:false});assert.deepEqual(state(k),{claimed:true,holder:A,tickets:1});
k="0v:"+randomUUID();issue(k);
b=await collide(handoff(k),prep(A,k));assert.notEqual(b.code,0);assert.match(b.err,/shared_intent_denied/);assert.deepEqual(state(k),{claimed:false,holder:B,tickets:0});
assert.equal(call("prepare",B,k,{caption:body,items:manifest}).state,"pending");assert.deepEqual(state(k),{claimed:true,holder:B,tickets:1});
// Failed ticket insert must rollback the claim in the same SQL statement.
k="0v:"+randomUUID();issue(k);
sql("create function media_batch_fixture.e3k_ticket_fault() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'e3k_ticket_fault'; end $$; create trigger e3k_ticket_fault before insert on media_batch_fixture.e6_ticket for each row when (new.client_id="+q(k)+") execute function media_batch_fixture.e3k_ticket_fault()");
try{assert.throws(()=>call("prepare",A,k,{caption:body,items:manifest}),/e3k_ticket_fault/);assert.deepEqual(state(k),{claimed:false,holder:A,tickets:0})}finally{sql("drop trigger e3k_ticket_fault on media_batch_fixture.e6_ticket; drop function media_batch_fixture.e3k_ticket_fault()")}
assert.equal(call("prepare",A,k,{caption:body,items:manifest}).state,"pending");assert.deepEqual(state(k),{claimed:true,holder:A,tickets:1});
// Caller starts valid but expires while queued for the same advisory lock.
k="0v:"+randomUUID();issue(k);
// Acquire the same batch lock directly without changing owner state.
const lock="select pg_advisory_xact_lock(hashtextextended("+q("batch:"+actor+":"+k.slice(3))+",0))";
const exp=Math.floor(Date.now()/1000)+3;
// Keep the transaction open until the second session has passed its first auth checks.
const holder=proc("e6expire-holder-"+randomUUID(),"begin; "+lock+"; select 'LOCK_HELD'");
let waiter;try{
 await until(()=>holder.out().includes("LOCK_HELD"),"expiry holder failed");
 const app="e6expire-"+randomUUID();waiter=proc(app,"set role e6_fixture_rpc_service;"+query("prepare",A,k,{caption:body,items:manifest,exp}));waiter.p.stdin.end();
 await until(()=>sql("select exists(select 1 from pg_stat_activity where application_name="+q(app)+" and wait_event='advisory')")==="t","expiry waiter failed");
 while(Date.now()/1000<=exp+0.1)await sleep(50);
 holder.p.stdin.end("commit;\n");assert.equal((await holder.done).code,0);const result=await waiter.done;assert.notEqual(result.code,0);assert.match(result.err,/owner_expired_after_lock/);assert.deepEqual(state(k),{claimed:false,holder:A,tickets:0});
}finally{if(holder.p.exitCode===null)holder.p.kill();if(waiter&&waiter.p.exitCode===null)waiter.p.kill()}
assert.equal(counts(),baseline);
console.log("ACTION-ONCE E3k PG RPC RACE PASS: two advisory waiters, claim/handoff both orders, fault rollback, auth expiry while waiting, zero extra message/asset/event");
