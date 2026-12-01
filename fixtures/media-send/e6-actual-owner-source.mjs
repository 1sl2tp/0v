// ACTUAL-OWNER-SOURCE-01: isolated source integration, not production migration.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {PNG} from "pngjs";
import {setupActualAuth} from "./actual-auth.mjs";
import {createHandler} from "./handler.node.mjs";
assert.equal(process.env.MEDIA_FIXTURE_CI,"1");
const db=new URL(process.env.DB_URL);
assert.equal(db.hostname,"127.0.0.1");assert.equal(db.port,"54322");assert.equal(db.pathname,"/postgres");
const env={...process.env};for(const k of Object.keys(env))if(k.startsWith("PG"))delete env[k];
function sql(s){return execFileSync("psql",[db.href,"-X","-qAt","-v","ON_ERROR_STOP=1"],{input:s,encoding:"utf8",env,stdio:["pipe","pipe","pipe"]}).trim()}
// Local container bootstrap only: existing storage schema belongs to Supabase, not postgres.
// No permission changes in hosted DBs, no auth/anon/service grants, no production connection.
const localContainer=process.env.LOCAL_DB_CONTAINER;
assert.match(localContainer,/^supabase_db_0v-local-auth$/);
assert.equal(execFileSync("docker",["ps","--filter","name=^/"+localContainer+"$","--format","{{.Names}}"],{encoding:"utf8"}).trim(),localContainer);
const adminSql=s=>execFileSync("docker",["exec","-i","-e","PGPASSWORD",localContainer,"psql","-U","supabase_admin","-d","postgres","-X","-qAt","-v","ON_ERROR_STOP=1"],{input:s,encoding:"utf8",env:{...env,PGPASSWORD:decodeURIComponent(db.password)},stdio:["pipe","pipe","pipe"]}).trim();
assert.equal(adminSql("select current_user||\x27/\x27||current_database()"),"supabase_admin/postgres");
const q=x=>x==null?"NULL":"'"+String(x).replaceAll("'","''")+"'";
assert.equal(sql("select current_database()"),"postgres");
assert.equal(sql("select to_regclass('public.v21_messages') is null"),"t");
const actual=await setupActualAuth();
const {user,A,B}=actual,actor=randomUUID(),peer=randomUUID(),room=randomUUID(),client="0v:"+randomUUID();
assert.equal(sql("select count(*) from auth.sessions where user_id="+q(user)+" and id in ("+q(A)+","+q(B)+") and aal::text='aal2'"),"2");
adminSql(`
-- Only initialize disposable Storage metadata when the local Storage service is excluded.
create schema if not exists storage;
create table if not exists storage.buckets(id text primary key,name text not null,public boolean default false);
create table if not exists storage.objects(id uuid primary key,bucket_id text not null references storage.buckets,name text not null,owner_id text,version text,metadata jsonb);
alter table storage.objects add column if not exists archived_at timestamptz;
alter table storage.objects add column if not exists is_delete_marker boolean not null default false;
insert into storage.buckets(id,name,public) values('v21-media','v21-media',false) on conflict(id) do nothing;
-- postgres is the original SQL owner. Give only the disposable owner/setup role metadata access.
grant usage on schema storage to postgres;
grant select,insert,update on storage.objects to postgres;
`);
console.log("LOCAL STORAGE BOOTSTRAP PASS: fixture owner metadata access only; no application role grants");
sql(`
create schema v21_private;
create table public.v21_accounts(id uuid primary key,auth_user_id uuid,role text not null,version int not null default 1,deleted_at timestamptz,locked_at timestamptz);
create table public.v21_conversations(id uuid primary key,member_a uuid not null references public.v21_accounts,member_b uuid not null references public.v21_accounts);
create table public.v21_messages(id uuid primary key default gen_random_uuid(),conversation_id uuid not null references public.v21_conversations,sender_account_id uuid not null references public.v21_accounts,client_id text not null,body text not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz,version int not null default 1,constraint v21_messages_sender_account_id_client_id_key unique(sender_account_id,client_id));
create table public.v21_media_assets(id uuid primary key,conversation_id uuid not null references public.v21_conversations,message_id uuid not null references public.v21_messages,owner_account_id uuid not null references public.v21_accounts,kind text not null,file_name text,mime_type text not null,size_bytes bigint not null,duration_ms int,storage_key text not null unique,content_hash text,width_px int,height_px int,sort_index int not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz,version int not null default 1);
-- Public fixture tables are private to the owner even in the disposable DB.
alter table public.v21_accounts enable row level security;
alter table public.v21_conversations enable row level security;
alter table public.v21_messages enable row level security;
alter table public.v21_media_assets enable row level security;
revoke all on public.v21_accounts,public.v21_conversations,public.v21_messages,public.v21_media_assets from public,anon,authenticated,service_role;
-- Test-only observer, not an outbox or a writer of canonical rows.
create table v21_private.fixture_message_insert_observer(message_id uuid primary key);
create function v21_private.fixture_observe_insert() returns trigger language plpgsql as $$ begin insert into v21_private.fixture_message_insert_observer values(new.id);return new;end $$;
create trigger fixture_observe_insert after insert on public.v21_messages for each row execute function v21_private.fixture_observe_insert();
-- Legacy CHAT session authority is outside this isolated 0v test; fail closed.
create function v21_private.require_active_account(uuid) returns uuid language plpgsql as $$ begin raise exception 'legacy_not_under_test';end $$;
revoke all on function v21_private.require_active_account(uuid) from public,anon,authenticated,service_role;
`);
const source=process.env.OWNER_SOURCE_DIR;
const stages=[["MEDIA_SEND_PRODUCTION_PHASE1_PRIVATE_FOUNDATION.sql","88ae9c31a93e68f243d6ebd68029c9b3c44212d3"],["MEDIA_SEND_PRODUCTION_PHASE2_CORE_OWNER.sql","c1b6ecb6ce5a1495c379ca73e29d80c76419be67"]];
for(const [name,hash] of stages){
 const raw=readFileSync(source+"/docs/proposed-sql/"+name);
 assert.equal(createHash("sha1").update("blob "+raw.length+"\\0".replace("\\0","\0")).update(raw).digest("hex"),hash);
 const s=raw.toString(),end=s.indexOf("$preflight$;",s.indexOf("DO $preflight$"));
 assert(end>0); // only omit production-cutover preflight, never change owner bodies
 sql("begin;\n"+s.slice(end+"$preflight$;".length)+"\ncommit;");
}
sql("insert into public.v21_accounts(id,auth_user_id,role) values("+[actor,user,"admin"].map(q).join(",")+"),("+[peer,randomUUID(),"user"].map(q).join(",")+");insert into public.v21_conversations values("+[room,actor,peer].map(q).join(",")+")");
const base="https://isolated-owner.invalid",origin="https://1sl2tp.github.io",service="fixture-local-owner";
const actualFetch=globalThis.fetch,store=new Map();let loseAck=true,reads=0;
const png=new PNG({width:16,height:24});png.data.fill(123);const bytes=PNG.sync.write(png);
const images=[0,1].map(()=>({id:randomUUID(),sha256:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,mime:"image/png",width:16,height:24}));
const prep={room,client_id:client,body:"Exact source owner fixture",images},fin={room,client_id:client};
const counts=()=>sql("select (select count(*) from public.v21_messages)||','||(select count(*) from public.v21_media_assets)||','||(select count(*) from v21_private.fixture_message_insert_observer)");
const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
function rpc(p){
 const args=[p.p_action,JSON.stringify(p.p_verified_claims),p.p_room,p.p_client_id,p.p_body,p.p_manifest==null?null:JSON.stringify(p.p_manifest),p.p_proof==null?null:JSON.stringify(p.p_proof),p.p_path].map(q);
 return JSON.parse(sql("set role service_role;set request.jwt.claims='{\"role\":\"service_role\"}';select public.v21_media_owner_e6("+args.join(",")+")"));
}
globalThis.fetch=async(url,init)=>{
 const u=new URL(url);assert.equal(u.origin,base);
 if(u.pathname==="/auth/v1/user")return actualFetch(actual.api+"/auth/v1/user",{headers:{apikey:actual.anon,Authorization:init.headers.Authorization},redirect:"error"});
 assert.equal(init.headers.Authorization,"Bearer "+service);
 if(u.pathname.startsWith("/storage/v1/object/authenticated/v21-media/")){reads++;const b=store.get(u.pathname.split("/v21-media/")[1]);return b?new Response(b):reply(404,{})}
 assert.equal(u.pathname,"/rest/v1/rpc/v21_media_owner_e6");
 const p=JSON.parse(init.body);
 try{const x=rpc(p);if(p.p_action==="finish"&&loseAck){loseAck=false;return reply(503,{})}return reply(200,x)}catch(e){const msg=String(e.stderr||"").split("\n").find(x=>x.startsWith("ERROR:"));console.log("OWNER RPC",p.p_action,msg?.replace(/[^a-zA-Z0-9_ :.-]/g,"").slice(0,160)||"denied");return reply(403,{})}
};
let handler=createHandler({base,service,origin});
const run=(token,route,p)=>handler(new Request(base+"/functions/v1/v21-media-owner-e6/"+route,{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(p)}));
try{
 assert.equal(counts(),"0,0,0");
 assert.equal((await run(actual.aal1,"prepare",prep)).status,403);
 assert.equal((await run(actual.forged,"prepare",prep)).status,401);
 const p=await run(actual.tokenA,"prepare",prep);assert.equal(p.status,200);
 const paths=(await p.json()).paths;assert.deepEqual(paths,images.map(x=>actor+"/"+room+"/"+x.id));
 assert.equal((await run(actual.tokenB,"prepare",prep)).status,403);
 assert.equal((await run(actual.tokenB,"finish",fin)).status,403);
 assert.equal(counts(),"0,0,0");
 for(const [i,path] of paths.entries()){store.set(path,bytes);sql("insert into storage.objects(id,bucket_id,name,owner_id,version,metadata) values("+[randomUUID(),"v21-media",path,user,randomUUID(),JSON.stringify({mimetype:"image/png",size:bytes.length})].map(q).join(",")+")")}
 const bad=Buffer.from(bytes);bad[bad.length-1]^=1;store.set(paths[1],bad);
 assert.equal((await run(actual.tokenA,"finish",fin)).status,400);assert.equal(counts(),"0,0,0");
 store.set(paths[1],bytes);
 assert.equal((await run(actual.tokenA,"finish",fin)).status,503);assert.equal(counts(),"1,2,1");
 const r=reads;handler=createHandler({base,service,origin});
 const replay=await run(actual.tokenA,"finish",fin);assert.equal(replay.status,200);assert.equal(reads,r);
 const ack=(await replay.json()).ack;assert.equal(ack.message.client_id,client);assert.deepEqual(ack.media.map(x=>x.id),images.map(x=>x.id));
 assert.equal((await run(actual.tokenB,"finish",fin)).status,403);
 sql("update public.v21_accounts set version=2 where id="+q(peer));
 assert.equal((await run(actual.tokenA,"finish",fin)).status,403);assert.equal(counts(),"1,2,1");
 sql("update public.v21_accounts set version=1 where id="+q(peer));
 // Actual session removal rather than synthetic membership flag.
 adminSql("delete from auth.sessions where id="+q(A));
 const revoked=await run(actual.tokenA,"finish",fin);assert([401,403].includes(revoked.status));assert.equal(counts(),"1,2,1");
 console.log("ACTUAL OWNER SOURCE PASS: exact GitHub CHAT phase1/phase2 owner functions and canonical core, real Auth sessions, original E6 handler; AAL1/forged/cross-session/changed revision/removed session denied; corrupt-second rollback; one message/two assets/one observed insert; lost ACK replay zero byte reads. Isolated production-shaped tables, fixture Storage bytes; actual production trigger/legacy wrapper parity not tested.");
 // Current official dispatcher has no shared intent routes. Prove this remains gated.
 const v=sql("select pg_get_functiondef('public.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text)'::regprocedure)");
 assert(!v.includes("issue_intent")&&!v.includes("handoff_intent"));
 console.log("SHARED INTENT GAP CONFIRMED: existing owner lacks issue/handoff; do not enable or claim admission integration.");
}finally{globalThis.fetch=actualFetch}
