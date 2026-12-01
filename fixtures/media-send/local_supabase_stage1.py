"""CI-only local Supabase service proof. No cloud credentials, no production schema."""
import base64, hashlib, hmac, io, json, os, secrets, struct, subprocess, time, uuid
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
from urllib.error import HTTPError
from urllib.parse import urlparse
from PIL import Image
from general_image_verify import verify_general_image

assert os.environ.get("MEDIA_LOCAL_CI")=="1"
BASE="http://127.0.0.1:54321"
DB="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
# Read generated local status without sourcing shell code or logging keys.
status={}
for line in subprocess.check_output(["supabase","status","-o","env"],text=True).splitlines():
    if "=" in line:
        k,v=line.split("=",1); status[k]=v.strip('"')
assert status["API_URL"]==BASE and status["DB_URL"]==DB
KEY=status["ANON_KEY"]; SERVICE=status["SERVICE_ROLE_KEY"]
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
opener=build_opener(ProxyHandler({}),NoRedirect())
def req(path,token=None,method="GET",body=None,mime="application/json",deny=False):
    assert path.startswith(("/auth/v1/","/storage/v1/","/rest/v1/"))
    data=body if isinstance(body,bytes) else (json.dumps(body).encode() if body is not None else None)
    headers={"apikey":KEY,"Authorization":"Bearer "+(token or KEY),"Content-Type":mime,"x-upsert":"false"}
    try:
        with opener.open(Request(BASE+path,data=data,headers=headers,method=method),timeout=20) as r:
            result=r.read()
            assert not deny,"unexpected allowed request"
            return result
    except HTTPError as e:
        if deny and e.code in (400,401,403,404,409): return None
        try:
            code=json.loads(e.read()).get("error_code","")
        except (ValueError, AttributeError):
            code=""
        if not isinstance(code,str) or not code.replace("_","").isalnum(): code="unspecified"
        raise AssertionError(f"local API {method} {path.split('/')[1]} status {e.code} code={code}") from None
def js(*a,**kw): return json.loads(req(*a,**kw))
def sql(statement):
    return subprocess.check_output(["psql",DB,"-X","-qAt","-v","ON_ERROR_STOP=1","-c",statement],text=True).strip()
def q(v): return "'"+str(v).replace("'","''")+"'"
def aal(tok):
    body=tok.split(".")[1]; return json.loads(base64.urlsafe_b64decode(body+"="*(-len(body)%4)))["aal"]
def totp(secret):
    raw=base64.b32decode(secret.upper()+"="*(-len(secret)%8))
    d=hmac.new(raw,struct.pack(">Q",int(time.time())//30),hashlib.sha1).digest()
    return str((struct.unpack(">I",d[d[-1]&15:(d[-1]&15)+4])[0]&0x7fffffff)%1000000).zfill(6)
def user():
    email=uuid.uuid4().hex+"@example.invalid"; pw=secrets.token_urlsafe(24)
    u=js("/auth/v1/admin/users",SERVICE,"POST",{"email":email,"password":pw,"email_confirm":True})
    s=js("/auth/v1/token?grant_type=password",None,"POST",{"email":email,"password":pw})
    one=s["access_token"]; assert aal(one)=="aal1"
    f=js("/auth/v1/factors",one,"POST",{"factor_type":"totp","friendly_name":"ci-local"})
    c=js("/auth/v1/factors/"+f["id"]+"/challenge",one,"POST",{})
    v=js("/auth/v1/factors/"+f["id"]+"/verify",one,"POST",{"challenge_id":c["id"],"code":totp(f["totp"]["secret"])})
    two=v["access_token"]; assert aal(two)=="aal2"
    assert js("/auth/v1/user",two)["id"]==u["id"]
    return u["id"],one,two

# All DDL lives in disposable fixture tables. Never apply a repository migration.
assert sql("select current_database()")=="postgres"
sql("""
create table public.ci_media_member(actor uuid primary key, allowed boolean not null);
create table public.ci_media_ticket(path text primary key, actor uuid not null, expires timestamptz not null default now()+interval '15 minutes', sha text not null, size int not null, mime text not null);
create table public.ci_media_message(id uuid primary key default gen_random_uuid(), actor uuid not null, client_id uuid unique not null, body text not null, created_at timestamptz not null default now());
create table public.ci_media_asset(path text primary key references public.ci_media_ticket(path), message_id uuid not null references public.ci_media_message(id), position int not null, sha text not null, unique(message_id,position));
create table public.ci_media_event(message_id uuid primary key references public.ci_media_message(id), ack jsonb not null);
alter table public.ci_media_member enable row level security;
alter table public.ci_media_ticket enable row level security;
alter table public.ci_media_message enable row level security;
alter table public.ci_media_asset enable row level security;
alter table public.ci_media_event enable row level security;
revoke all on public.ci_media_member,public.ci_media_ticket,public.ci_media_message,public.ci_media_asset,public.ci_media_event from anon,authenticated;
grant select on public.ci_media_member,public.ci_media_ticket,public.ci_media_message,public.ci_media_asset,public.ci_media_event to authenticated;
create policy ci_member_read on public.ci_media_member for select to authenticated using(actor=auth.uid() and allowed and auth.jwt()->>'aal'='aal2');
create policy ci_ticket_read on public.ci_media_ticket for select to authenticated using(actor=auth.uid() and exists(select 1 from public.ci_media_member where actor=auth.uid()));
create policy ci_message_read on public.ci_media_message for select to authenticated using(exists(select 1 from public.ci_media_member where actor=auth.uid()));
create policy ci_asset_read on public.ci_media_asset for select to authenticated using(exists(select 1 from public.ci_media_member where actor=auth.uid()));
create policy ci_event_read on public.ci_media_event for select to authenticated using(exists(select 1 from public.ci_media_member where actor=auth.uid()));
insert into storage.buckets(id,name,public) values('ci-media','ci-media',false);
create policy ci_media_upload on storage.objects for insert to authenticated with check(bucket_id='ci-media' and exists(select 1 from public.ci_media_ticket t where t.path=name and t.actor=auth.uid() and t.expires>now()));
create policy ci_media_read on storage.objects for select to authenticated using(bucket_id='ci-media' and exists(select 1 from public.ci_media_member where actor=auth.uid()) and (exists(select 1 from public.ci_media_ticket t where t.path=name and t.expires>now()) or exists(select 1 from public.ci_media_asset a where a.path=name)));
alter publication supabase_realtime add table public.ci_media_event;
notify pgrst,'reload schema';
""")
a,a1,a2=user(); b,b1,b2=user()
sql("insert into public.ci_media_member values("+q(a)+",true),("+q(b)+",true)")
print("LOCAL AUTH PASS two real users, TOTP challenge, AAL1/AAL2",flush=True)
buf=io.BytesIO(); Image.new("RGB",(16,24),(50,100,150)).save(buf,format="PNG")
blob=buf.getvalue(); sha=hashlib.sha256(blob).hexdigest()
path=a+"/"+str(uuid.uuid4()); obj="/storage/v1/object/ci-media/"+path
req(obj,a2,"POST",blob,"image/png",deny=True) # no ticket
sql("insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(path,a,sha,len(blob),"image/png")))+")")
req(obj,a1,"POST",blob,"image/png",deny=True)
req(obj,b2,"POST",blob,"image/png",deny=True)
req(obj,a2,"POST",blob,"image/png")
req(obj,a2,"PUT",blob+b"bad","image/png",deny=True)
download="/storage/v1/object/authenticated/ci-media/"+path
actual=req(download,a2); assert actual==blob
proof=verify_general_image(actual,len(blob),sha,"image/png")
assert (proof["width"],proof["height"])==(16,24)
assert req(download,SERVICE)==blob
print("LOCAL STORAGE PASS private exact ticket, wrong user/AAL1 denied, immutable bytes SHA256",flush=True)
# Stage 1 probes the real services. The full existing Bridge ticket/atomic owner
# and two-browser cache adapter must still be wired to this stack before release.
sql("update public.ci_media_member set allowed=false where actor="+q(a))
req(download,a2,deny=True)
req(obj,a2,"POST",blob,"image/png",deny=True)
req("/storage/v1/object/ci-media",SERVICE,"DELETE",{"prefixes":[path]})
req(download,SERVICE,deny=True)
assert sql("select count(*) from storage.objects where bucket_id='ci-media'")=="0"
print("LOCAL REVOKE/CLEANUP PASS current permission denies read, Storage API deletes fixture bytes",flush=True)
# E2: one isolated room, trusted fixture owner, real Storage and PostgreSQL.
# Neither the fixture DB function nor its privileged credentials is browser-accessible.
from concurrent.futures import ThreadPoolExecutor
import queue, threading
sql("""
update public.ci_media_member set allowed=true;
create schema ci_media_private;
revoke all on schema ci_media_private from public,anon,authenticated;
create table ci_media_private.batch(
 client_id uuid primary key, actor uuid not null, session_id uuid not null,
 body text not null, manifest jsonb not null, expires timestamptz not null default now()+interval '15 minutes'
);
alter table public.ci_media_ticket add column batch_id uuid references ci_media_private.batch(client_id),
 add column object_version text, add column position int;
create function ci_media_private.commit_batch(p_actor uuid,p_session uuid,p_client uuid,p_body text,p_manifest jsonb)
returns jsonb language plpgsql set search_path='' as $ci_batch$
declare t ci_media_private.batch; item jsonb; ticket public.ci_media_ticket; mid uuid; result jsonb; pos int:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_client::text,0));
 perform 1 from public.ci_media_member where actor=p_actor and allowed for share;
 if not found then raise exception 'membership_denied'; end if;
 perform 1 from auth.sessions where id=p_session and user_id=p_actor and aal::text='aal2' and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception 'session_denied'; end if;
 select * into strict t from ci_media_private.batch where client_id=p_client for update;
 if (t.actor,t.session_id,t.body,t.manifest) is distinct from (p_actor,p_session,p_body,p_manifest) then raise exception 'manifest_conflict'; end if;
 select id into mid from public.ci_media_message where client_id=p_client;
 if found then select ack into strict result from public.ci_media_event where message_id=mid; return result; end if;
 if t.expires<=now() or jsonb_array_length(p_manifest) not between 1 and 8 then raise exception 'ticket_invalid'; end if;
 for item in select value from jsonb_array_elements(p_manifest) loop
  select * into strict ticket from public.ci_media_ticket where path=item->>'path' and actor=p_actor and batch_id=p_client and position=pos and expires>now() for share;
  if ticket.object_version is null or (ticket.sha,ticket.size,ticket.mime) is distinct from (item->>'sha',(item->>'size')::int,item->>'mime') then raise exception 'proof_mismatch'; end if;
  perform 1 from storage.objects where bucket_id='ci-media' and name=ticket.path and owner_id=p_actor::text and version::text=ticket.object_version for share;
  if not found then raise exception 'storage_identity_changed'; end if;
  pos:=pos+1;
 end loop;
 insert into public.ci_media_message(actor,client_id,body) values(p_actor,p_client,p_body) returning id into mid;
 insert into public.ci_media_asset(path,message_id,position,sha)
  select value->>'path',mid,(ordinality-1)::int,value->>'sha' from jsonb_array_elements(p_manifest) with ordinality;
 result:=jsonb_build_object('message_id',mid,'client_id',p_client,'body',p_body,'assets',p_manifest);
 insert into public.ci_media_event values(mid,result);
 return result;
end $ci_batch$;
revoke all on function ci_media_private.commit_batch(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
""")
def session_id(token):
    p=token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(p+"="*(-len(p)%4)))["session_id"]
sid=session_id(a2)
def counts():
    return tuple(int(sql("select count(*) from public.ci_media_"+t)) for t in ("message","asset","event"))
def prepare(n, label=None):
    client=str(uuid.uuid4()); body=label or "Fixture batch "+str(n); manifest=[]; blobs=[]
    for i in range(n):
        mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(i*20,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        data=buf.getvalue(); path=a+"/"+str(uuid.uuid4())
        manifest.append(dict(path=path,sha=hashlib.sha256(data).hexdigest(),size=len(data),mime=mime,width=16+i,height=24))
        blobs.append(data)
    sql("insert into ci_media_private.batch(client_id,actor,session_id,body,manifest) values("+",".join(map(q,(client,a,sid,body,json.dumps(manifest))))+")")
    for i,item in enumerate(manifest):
        sql("insert into public.ci_media_ticket(path,actor,sha,size,mime,batch_id,position) values("+",".join(map(q,(item["path"],a,item["sha"],item["size"],item["mime"],client,i)))+")")
    return client,body,manifest,blobs
def attest(batch):
    client,body,manifest,blobs=batch
    for i,(item,data) in enumerate(zip(manifest,blobs)):
        path=item["path"]
        req("/storage/v1/object/ci-media/"+path,a2,"POST",data,item["mime"])
        actual=req("/storage/v1/object/authenticated/ci-media/"+path,SERVICE)
        proof=verify_general_image(actual,item["size"],item["sha"],item["mime"])
        assert (proof["width"],proof["height"])==(16+i,24)
        version=sql("select version from storage.objects where bucket_id='ci-media' and owner_id="+q(a)+" and name="+q(path))
        assert version
        sql("update public.ci_media_ticket set object_version="+q(version)+" where path="+q(path))
def commit(batch,token=a2):
    client,body,manifest,_=batch
    assert aal(token)=="aal2" and js("/auth/v1/user",token)["id"]==a
    return json.loads(sql("select ci_media_private.commit_batch("+",".join(map(q,(a,session_id(token),client,body,json.dumps(manifest))))+")"))
def rejected(fn):
    try: fn()
    except (subprocess.CalledProcessError,AssertionError): return
    raise AssertionError("unexpected commit")
# Two real WebSocket subscriptions using independent AAL2 tokens, no injected event.
node=r"""
const fs=require('node:fs');
const {key,tokens}=JSON.parse(fs.readFileSync(0,'utf8'));
let ready=0;const sockets=[];
for(const [i,token] of tokens.entries()){
 const ws=new WebSocket('ws://127.0.0.1:54321/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
 sockets.push(ws);const topic='realtime:ci-media-'+i;
 ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_media_event'}]},access_token:token}}));
 ws.onmessage=e=>{const m=JSON.parse(e.data);
  if(m.event==='phx_reply'&&m.ref==='1'&&m.payload.status!=='ok'){console.log('ERROR');process.exit(1)}
  if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes'){if(++ready===2)console.log('READY')}
  if(m.event==='postgres_changes')console.log(JSON.stringify({i,id:m.payload.data.record.message_id}));
 };
 ws.onerror=()=>{console.log('ERROR');process.exit(1)};
}
setInterval(()=>sockets.forEach(ws=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))}),15000);
"""
p=subprocess.Popen(["node","-e",node],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1)
p.stdin.write(json.dumps(dict(key=KEY,tokens=[a2,b2]))); p.stdin.close()
lines=queue.Queue()
def collect():
    for line in p.stdout: lines.put(line.strip())
threading.Thread(target=collect,daemon=True).start()
def receive(timeout=45):
    try: return lines.get(timeout=timeout)
    except queue.Empty: raise AssertionError("Realtime timeout") from None
try:
    assert receive()=="READY","Realtime subscription"
    all_paths=[]
    for n in range(1,9):
        before=counts(); batch=prepare(n); assert counts()==before
        attest(batch); assert counts()==before
        with ThreadPoolExecutor(2) as pool:
            f1=pool.submit(commit,batch); f2=pool.submit(commit,batch); x=f1.result(); y=f2.result()
        assert x==y and x["assets"]==batch[2]
        assert counts()==(before[0]+1,before[1]+n,before[2]+1)
        assert commit(batch)==x
        ids=[json.loads(receive()),json.loads(receive())]
        assert {m["i"] for m in ids}=={0,1} and all(m["id"]==x["message_id"] for m in ids)
        for tok in (a2,b2):
            rows=js("/rest/v1/ci_media_asset?message_id=eq."+x["message_id"]+"&order=position.asc",tok)
            assert [m["path"] for m in rows]==[m["path"] for m in batch[2]]
            for item in batch[2]:
                assert hashlib.sha256(req("/storage/v1/object/authenticated/ci-media/"+item["path"],tok)).hexdigest()==item["sha"]
        all_paths.extend(m["path"] for m in batch[2])
        print(f"LOCAL BATCH PASS n={n} one message/event exact replay and real Realtime A/B",flush=True)
    partial=prepare(2); before=counts()
    rejected(lambda:commit(partial)); assert counts()==before
    changed=(batch[0],batch[1]+" changed",batch[2],batch[3])
    rejected(lambda:commit(changed)); assert counts()==before
    sql("update public.ci_media_member set allowed=false where actor="+q(b))
    assert js("/rest/v1/ci_media_message",b2)==[]
    req("/storage/v1/object/authenticated/ci-media/"+all_paths[0],b2,deny=True)
    assert len(js("/rest/v1/ci_media_message",a2))==8
    sql("update public.ci_media_member set allowed=false where actor="+q(a))
    rejected(lambda:commit(batch)); assert counts()==before
    req("/storage/v1/object/ci-media",SERVICE,"DELETE",{"prefixes":all_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media'")=="0"
    print("LOCAL BATCH REVOKE/CLEANUP PASS, actual browser cache/F5 remains pending",flush=True)
finally:
    p.terminate(); p.wait(timeout=10)


# E3: the unchanged 0v runtime runs in Chromium/WebKit; only its SDK boundary
# maps the fixture's local REST/Realtime/Storage interfaces to the existing RPC contract.
from pathlib import Path
root=Path(__file__).resolve().parents[2]
sql("update public.ci_media_member set allowed=true")
browser=subprocess.Popen(["node",str(root/"tests/media-send-local-browser.cjs")],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
def send(value):
    browser.stdin.write(json.dumps(value)+"\n"); browser.stdin.flush()
send(dict(key=KEY,tokens=[a2,b2],users=[a,b]))
commands=queue.Queue()
def read_commands():
    for line in browser.stdout: commands.put(line.strip())
    commands.put("EOF")
threading.Thread(target=read_commands,daemon=True).start()
browser_paths=[]; completed=set(); current=None
try:
    while True:
        try: line=commands.get(timeout=120)
        except queue.Empty: raise AssertionError("browser fixture timeout") from None
        if line=="FINISH": break
        if line=="EOF": raise AssertionError("browser exited before FINISH")
        msg=json.loads(line); action=msg["action"]; engine=msg["engine"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert current is None and engine not in completed
            sql("update public.ci_media_member set allowed=true")
            batch=prepare(2,"Browser fixture "+engine)
            before=counts(); attest(batch); ack=commit(batch)
            assert counts()==(before[0]+1,before[1]+2,before[2]+1)
            assert commit(batch)==ack
            browser_paths.extend(m["path"] for m in batch[2])
            current=engine
            send(dict(message_id=ack["message_id"]))
        elif action=="revoke":
            assert current==engine
            sql("update public.ci_media_member set allowed=false where actor="+q(b))
            assert js("/rest/v1/ci_media_message",b2)==[]
            send(dict(revoked=True))
        elif action=="done":
            assert current==engine and engine not in completed
            completed.add(engine); current=None
            print("LOCAL RUNTIME CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true")
            send(dict(ok=True))
        else: raise AssertionError("unexpected browser action")
    assert completed=={"chromium","webkit"} and browser.wait(timeout=15)==0
finally:
    if browser.poll() is None: browser.terminate(); browser.wait(timeout=10)
    if browser_paths: req("/storage/v1/object/ci-media",SERVICE,"DELETE",{"prefixes":browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media'")=="0"
    print("LOCAL BROWSER STORAGE CLEANUP PASS",flush=True)


# E4 starts only after the unchanged E1–E3 proof.
from local_composer_e4 import run as run_composer_e4
run_composer_e4(globals())

# E5 authority proof only: source pinned to CHAT candidate f8a5699, schema names
# remapped to disposable fixture tables. No canonical writer or gateway exposed.
# Auth sessions are real local Supabase sessions; account UUID != Auth user UUID.
sql("""
create table ci_media_private.e5_accounts(id uuid primary key, auth_user_id uuid unique not null, role text not null, deleted_at timestamptz, locked_at timestamptz);
create table ci_media_private.e5_conversations(id uuid primary key, member_a uuid not null, member_b uuid not null);
create function ci_media_private.resolve_0v_media_admin(p_conversation_id uuid)
returns table(account_id uuid, auth_session_id uuid, contact_id uuid)
language plpgsql
security invoker
set search_path = ''
as $media_admin$
declare
  claims jsonb := auth.jwt();
  user_id_verified uuid := auth.uid();
  sid uuid;
  me uuid;
  peer_id uuid;
  expiry numeric;
begin
  if user_id_verified is null
     or (claims->>'role') is distinct from 'authenticated'
     or (claims->>'aal') is distinct from 'aal2'
     or (claims->>'is_anonymous') is distinct from 'false'
     or p_conversation_id is null
     or coalesce(claims->>'exp','') !~ '^[0-9]{1,12}$'
  then raise exception 'media_admin_authentication_required' using errcode='42501'; end if;
  expiry := (claims->>'exp')::numeric;
  if expiry <= extract(epoch from clock_timestamp()) then
    raise exception 'media_admin_session_denied' using errcode='42501';
  end if;
  begin
    sid := nullif(claims->>'session_id','')::uuid;
  exception when invalid_text_representation then
    raise exception 'media_admin_session_denied' using errcode='42501';
  end;
  if sid is null then raise exception 'media_admin_session_denied' using errcode='42501'; end if;

  select a.id into strict me
  from ci_media_private.e5_accounts a
  join auth.sessions s on s.id=sid and s.user_id=a.auth_user_id
  where a.auth_user_id=user_id_verified and a.role='admin'
    and a.deleted_at is null and a.locked_at is null
    and s.aal::text='aal2'
    and (s.not_after is null or s.not_after>clock_timestamp())
  for share of a,s;

  select p.id into strict peer_id
  from ci_media_private.e5_conversations c
  join ci_media_private.e5_accounts p on p.id=case when c.member_a=me then c.member_b else c.member_a end
  where c.id=p_conversation_id and me in(c.member_a,c.member_b)
    and p.id<>me and p.role='user' and p.deleted_at is null and p.locked_at is null
  for share of c,p;

  if expiry <= extract(epoch from clock_timestamp()) then
    raise exception 'media_admin_session_denied' using errcode='42501';
  end if;
  return query select me,sid,peer_id;
exception when no_data_found or too_many_rows then
  raise exception 'media_admin_scope_denied' using errcode='42501';
end;
$media_admin$;

revoke all on function ci_media_private.resolve_0v_media_admin(uuid)
from public, anon, authenticated;


""")
e5_admin,e5_contact,e5_room,e5_other=(str(uuid.uuid4()) for _ in range(4))
sql("insert into ci_media_private.e5_accounts(id,auth_user_id,role) values ("+",".join(map(q,(e5_admin,a,"admin")))+"),("+",".join(map(q,(e5_contact,b,"user")))+"); insert into ci_media_private.e5_conversations values("+",".join(map(q,(e5_room,e5_admin,e5_contact)))+")")
assert e5_admin!=a and e5_contact!=b
def e5_claims(token, actor):
    assert js("/auth/v1/user",token)["id"]==actor
    part=token.split(".")[1]
    claims=json.loads(base64.urlsafe_b64decode(part+"="*(-len(part)%4)))
    assert claims["sub"]==actor
    return claims
e5_verified=e5_claims(a2,a)
e5_aal1=e5_claims(a1,a)
e5_peer=e5_claims(b2,b)
def e5_context(claims):
    # Trusted SQL-only harness; this is not an HTTP endpoint or JWT verifier.
    return "do $claims$ begin perform set_config('request.jwt.claims',"+q(json.dumps(claims))+",true); end $claims$; "
def e5_resolve(room):
    return "select account_id::text||':'||auth_session_id::text||':'||contact_id::text from ci_media_private.resolve_0v_media_admin("+q(room)+")"
def e5_denied(label,claims,room=e5_room,change=""):
    call="perform * from ci_media_private.resolve_0v_media_admin("+q(room)+");"
    sql("begin; "+e5_context(claims)+change+" do $deny$ begin "+call+" raise exception 'unexpected_authority'; exception when insufficient_privilege then null; end $deny$; rollback;")
    print("LOCAL E5 AUTHORITY DENIED "+label,flush=True)
assert sql("begin; "+e5_context(e5_verified)+e5_resolve(e5_room)+"; rollback;")==":".join((e5_admin,e5_verified["session_id"],e5_contact))
assert sql("select has_function_privilege('authenticated','ci_media_private.resolve_0v_media_admin(uuid)','execute') or has_function_privilege('anon','ci_media_private.resolve_0v_media_admin(uuid)','execute')")=="f"
e5_denied("aal1",e5_aal1)
e5_denied("non-admin",e5_peer)
e5_denied("wrong-room",e5_verified,e5_other)
e5_denied("anonymous",{**e5_verified,"is_anonymous":True})
e5_denied("expired-jwt",{**e5_verified,"exp":1})
e5_denied("wrong-auth-session",{**e5_verified,"session_id":e5_peer["session_id"]})
e5_denied("expired-session",e5_verified,change="update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id="+q(e5_verified["session_id"])+";")
e5_denied("locked-admin",e5_verified,change="update ci_media_private.e5_accounts set locked_at=clock_timestamp() where id="+q(e5_admin)+";")
e5_denied("locked-contact",e5_verified,change="update ci_media_private.e5_accounts set locked_at=clock_timestamp() where id="+q(e5_contact)+";")
e5_denied("deleted-contact",e5_verified,change="update ci_media_private.e5_accounts set deleted_at=clock_timestamp() where id="+q(e5_contact)+";")
assert sql("begin; "+e5_context(e5_verified)+e5_resolve(e5_room)+"; rollback;")==":".join((e5_admin,e5_verified["session_id"],e5_contact))
assert sql("select count(*) from storage.objects where bucket_id='ci-media'")=="0"
print("LOCAL E5 AUTHORITY PASS separate account/Auth IDs; 10 denial cases; no public execute; no writer",flush=True)

# E5 integrated owner fixture. Exact CHAT candidate core cae0141 + commit
# a10b2b8 remapped to private test tables and disposable Storage bucket.
# Synthetic legacy app-session binding and simplified schema, NOT production
# trigger parity. No new public production RPC or second message writer.
# E4 deliberately leaves both synthetic actors revoked. Reset ONLY the
# old fixture's upload-read gate for E5's separate room and bucket.
sql("update public.ci_media_member set allowed=true,revision=revision+1")
sql("""
alter table ci_media_private.e5_accounts add column version int not null default 1;
create table ci_media_private.e5_messages(
 id uuid primary key default gen_random_uuid(), conversation_id uuid not null,
 sender_account_id uuid not null, client_id text not null, body text not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 deleted_at timestamptz, version int not null default 1,
 constraint v21_messages_sender_account_id_client_id_key unique(sender_account_id,client_id)
);
create table ci_media_private.e5_assets(
 id uuid primary key, conversation_id uuid not null, message_id uuid not null references ci_media_private.e5_messages(id),
 owner_account_id uuid not null, kind text not null, file_name text, mime_type text not null,
 size_bytes bigint not null, duration_ms int, storage_key text not null unique, content_hash text,
 width_px int,height_px int,sort_index int not null,created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),deleted_at timestamptz,version int not null default 1
);
create table ci_media_private.e5_app_session(id uuid primary key,actor uuid not null,auth_session uuid not null);
create function ci_media_private.require_active_account(p_app_session_id uuid) returns uuid
language plpgsql set search_path='' as $fixture$
declare me uuid;
begin
 select a.id into strict me from ci_media_private.e5_app_session p
 join ci_media_private.e5_accounts a on a.id=p.actor
 join auth.sessions s on s.id=p.auth_session and s.user_id=a.auth_user_id
 where p.id=p_app_session_id and a.auth_user_id=auth.uid()
 and s.id=(auth.jwt()->>'session_id')::uuid and a.deleted_at is null and a.locked_at is null
 and (s.not_after is null or s.not_after>clock_timestamp());
 return me;
end;$fixture$;
revoke all on function ci_media_private.require_active_account(uuid) from public,anon,authenticated;
-- Local Storage may lack newer production archive columns. Read optional
-- metadata fields via to_jsonb(o) only in this fixture; never alter managed Storage.
insert into storage.buckets(id,name,public) values('ci-media-e5','ci-media-e5',false);
create policy ci_e5_upload on storage.objects for insert to authenticated
with check(bucket_id='ci-media-e5' and exists(
 select 1 from public.ci_media_ticket t where t.path=name and t.actor=auth.uid() and t.expires>now()));
-- NOT APPLIED. E5 single writer extraction from deployed metadata, 2026-12-01.
-- Apply only in disposable staging after reviewing owner ACL and wrapper parity.
-- Existing public wrapper keeps its signature and app-session authentication.
-- 0v: reserved namespace must be validated against legacy callers before release.
-- No browser can call core. Strict mode rejects existing client/asset IDs;
-- the future private ticket owner must perform exact receipt replay itself.
-- No new public API, no storage policy, no trigger/ledger changes.
CREATE FUNCTION ci_media_private.media_assets_send_core_e5(p_actor uuid, p_conversation_id uuid, p_client_id text, p_body text, p_assets jsonb, p_strict boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := p_actor;
  v_client text := left(btrim(coalesce(p_client_id,'')),120);
  v_body text := btrim(coalesce(p_body,''));
  v_count integer := case when jsonb_typeof(p_assets)='array' then jsonb_array_length(p_assets) else 0 end;
  v_json jsonb;
  v_ord bigint;
  v_asset_id uuid;
  v_kind text;
  v_file_name text;
  v_storage_key text;
  v_expected_key text;
  v_mime text;
  v_size bigint;
  v_hash text;
  v_width integer;
  v_height integer;
  v_duration integer;
  v_sort integer;
  v_object_mime text;
  v_object_size bigint;
  v_seen_ids uuid[] := '{}'::uuid[];
  v_message ci_media_private.e5_messages%rowtype;
  v_asset ci_media_private.e5_assets%rowtype;
  v_media jsonb := '[]'::jsonb;
begin
  if v_me is null or p_strict is null then raise exception 'media_authority_required'; end if;
  if not p_strict and v_client like '0v:%' then raise exception 'media_reserved_client_id'; end if;
  if v_client='' then raise exception 'client_id_required'; end if;
  if char_length(v_body)>8000 then raise exception 'invalid_message'; end if;
  if jsonb_typeof(p_assets) is distinct from 'array' then raise exception 'media_assets_required'; end if;
  if v_count<1 or v_count>12 then raise exception 'media_assets_count_out_of_range'; end if;

  if not exists(
    select 1 from ci_media_private.e5_conversations c
    where c.id=p_conversation_id and v_me in (c.member_a,c.member_b)
  ) then raise exception 'conversation_forbidden'; end if;

  for v_json,v_ord in
    select value,ordinality from jsonb_array_elements(p_assets) with ordinality
  loop
    begin v_asset_id:=nullif(v_json->>'id','')::uuid;
    exception when others then raise exception 'invalid_asset_id'; end;
    if v_asset_id is null then raise exception 'asset_id_required'; end if;
    if v_asset_id=any(v_seen_ids) then raise exception 'duplicate_asset_id'; end if;
    v_seen_ids:=array_append(v_seen_ids,v_asset_id);

    v_kind:=lower(btrim(coalesce(v_json->>'kind','')));
    v_file_name:=case
      when v_kind='file' then nullif(left(btrim(coalesce(v_json->>'file_name','')),255),'')
      else null
    end;
    v_storage_key:=btrim(coalesce(v_json->>'storage_key',''));
    v_mime:=split_part(lower(left(btrim(coalesce(v_json->>'mime_type','')),120)),';',1);
    v_size:=coalesce(nullif(v_json->>'size_bytes','')::bigint,0);
    v_hash:=nullif(lower(btrim(coalesce(v_json->>'content_hash',''))),'');
    v_width:=nullif(v_json->>'width_px','')::integer;
    v_height:=nullif(v_json->>'height_px','')::integer;
    v_duration:=nullif(v_json->>'duration_ms','')::integer;
    v_sort:=coalesce(nullif(v_json->>'sort_index','')::integer,(v_ord-1)::integer);

    if v_kind not in ('image','audio','file') then raise exception 'invalid_media_kind'; end if;
    if v_size<1 or v_size>15728640 then raise exception 'media_size_out_of_range'; end if;
    if v_sort<0 or v_sort>49 then raise exception 'invalid_sort_index'; end if;

    if v_kind='image' then
      if v_mime not like 'image/%' then raise exception 'invalid_image_mime'; end if;
      if v_duration is not null then raise exception 'invalid_image_duration'; end if;
      if (v_width is null)<>(v_height is null) then raise exception 'invalid_image_dimensions'; end if;
      if v_width is not null and (v_width<1 or v_width>20000 or v_height<1 or v_height>20000) then
        raise exception 'invalid_image_dimensions';
      end if;
      if v_hash is not null and v_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_content_hash'; end if;
    elsif v_kind='audio' then
      if v_mime not like 'audio/%' then raise exception 'invalid_audio_mime'; end if;
      if v_duration is not null and (v_duration<1 or v_duration>3600000) then raise exception 'audio_duration_out_of_range'; end if;
      if v_width is not null or v_height is not null then raise exception 'invalid_audio_dimensions'; end if;
      v_hash:=null;
    else
      if v_file_name is null then raise exception 'file_name_required'; end if;
      if v_mime not in (
        'application/pdf',
        'text/plain',
        'text/csv',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      ) then raise exception 'invalid_file_mime'; end if;
      if v_duration is not null or v_width is not null or v_height is not null then
        raise exception 'invalid_file_metadata';
      end if;
      v_hash:=null;
    end if;

    v_expected_key:=v_me::text||'/'||p_conversation_id::text||'/'||v_asset_id::text;
    if v_storage_key<>v_expected_key then raise exception 'invalid_storage_key'; end if;

    select split_part(lower(coalesce(o.metadata->>'mimetype','')),';',1),
           coalesce((o.metadata->>'size')::bigint,(o.metadata->>'contentLength')::bigint,0)
      into v_object_mime,v_object_size
    from storage.objects o
    where o.bucket_id='ci-media-e5'
      and o.name=v_storage_key
      and o.owner_id=(select auth.uid())::text
      and (to_jsonb(o)->>'archived_at') is null
      and not coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false)
    limit 1;

    if v_object_mime is null then raise exception 'media_object_missing'; end if;
    if v_object_mime<>v_mime then raise exception 'media_object_mime_mismatch'; end if;
    if v_object_size<>v_size then raise exception 'media_object_size_mismatch'; end if;
  end loop;

  if p_strict then
  insert into ci_media_private.e5_messages as m(conversation_id,sender_account_id,client_id,body)
  values(p_conversation_id,v_me,v_client,v_body)
  on conflict on constraint v21_messages_sender_account_id_client_id_key
  do nothing
  returning m.* into v_message;
    if not found then raise exception 'media_client_id_conflict'; end if;
  else
  insert into ci_media_private.e5_messages as m(conversation_id,sender_account_id,client_id,body)
  values(p_conversation_id,v_me,v_client,v_body)
  on conflict on constraint v21_messages_sender_account_id_client_id_key
  do update set client_id=excluded.client_id
  returning m.* into v_message;
  end if;

  for v_json,v_ord in
    select value,ordinality from jsonb_array_elements(p_assets) with ordinality
  loop
    v_asset_id:=(v_json->>'id')::uuid;
    v_kind:=lower(btrim(v_json->>'kind'));
    v_file_name:=case
      when v_kind='file' then nullif(left(btrim(coalesce(v_json->>'file_name','')),255),'')
      else null
    end;
    v_storage_key:=btrim(v_json->>'storage_key');
    v_mime:=split_part(lower(left(btrim(v_json->>'mime_type'),120)),';',1);
    v_size:=(v_json->>'size_bytes')::bigint;
    v_hash:=case when v_kind='image' then nullif(lower(btrim(coalesce(v_json->>'content_hash',''))),'') else null end;
    v_width:=case when v_kind='image' then nullif(v_json->>'width_px','')::integer else null end;
    v_height:=case when v_kind='image' then nullif(v_json->>'height_px','')::integer else null end;
    v_duration:=case when v_kind='audio' then nullif(v_json->>'duration_ms','')::integer else null end;
    v_sort:=coalesce(nullif(v_json->>'sort_index','')::integer,(v_ord-1)::integer);

    select * into v_asset from ci_media_private.e5_assets a where a.id=v_asset_id;
    if found then
      if p_strict then raise exception 'media_asset_conflict'; end if;
      if v_asset.owner_account_id is distinct from v_me
        or v_asset.conversation_id is distinct from p_conversation_id
        or v_asset.message_id is distinct from v_message.id
        or v_asset.kind is distinct from v_kind
        or v_asset.file_name is distinct from v_file_name
        or v_asset.storage_key is distinct from v_storage_key
        or v_asset.mime_type is distinct from v_mime
        or v_asset.size_bytes is distinct from v_size
        or v_asset.sort_index is distinct from v_sort
        or (v_kind='audio' and v_asset.duration_ms is distinct from v_duration)
      then raise exception 'media_asset_conflict'; end if;
    else
      insert into ci_media_private.e5_assets(
        id,conversation_id,message_id,owner_account_id,kind,file_name,mime_type,size_bytes,
        duration_ms,storage_key,content_hash,width_px,height_px,sort_index
      ) values(
        v_asset_id,p_conversation_id,v_message.id,v_me,v_kind,v_file_name,v_mime,v_size,
        v_duration,v_storage_key,v_hash,v_width,v_height,v_sort
      ) returning * into v_asset;
    end if;

    v_media:=v_media||jsonb_build_array(jsonb_build_object(
      'id',v_asset.id,'conversation_id',v_asset.conversation_id,'message_id',v_asset.message_id,
      'owner_account_id',v_asset.owner_account_id,'kind',v_asset.kind,'file_name',v_asset.file_name,
      'mime_type',v_asset.mime_type,'size_bytes',v_asset.size_bytes,'duration_ms',v_asset.duration_ms,
      'storage_key',v_asset.storage_key,'content_hash',v_asset.content_hash,
      'width_px',v_asset.width_px,'height_px',v_asset.height_px,
      'sort_index',v_asset.sort_index,'created_at',v_asset.created_at,'updated_at',v_asset.updated_at,
      'deleted_at',v_asset.deleted_at,'version',v_asset.version
    ));
  end loop;

  return jsonb_build_object(
    'message',jsonb_build_object(
      'id',v_message.id,'conversation_id',v_message.conversation_id,'sender_account_id',v_message.sender_account_id,
      'client_id',v_message.client_id,'body',v_message.body,'created_at',v_message.created_at,
      'updated_at',v_message.updated_at,'deleted_at',v_message.deleted_at,'version',v_message.version
    ),
    'media',v_media
  );
end;
$function$;

REVOKE ALL ON FUNCTION ci_media_private.media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION ci_media_private.e5_legacy_assets_send(p_app_session_id uuid, p_conversation_id uuid, p_client_id text, p_body text, p_assets jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $legacy$
BEGIN
  RETURN ci_media_private.media_assets_send_core_e5(ci_media_private.require_active_account(p_app_session_id),p_conversation_id,p_client_id,p_body,p_assets,false);
END;
$legacy$;

CREATE OR REPLACE FUNCTION ci_media_private.e5_legacy_images_send(p_app_session_id uuid, p_conversation_id uuid, p_client_id text, p_body text, p_assets jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := ci_media_private.require_active_account(p_app_session_id);
  v_assets jsonb;
  v_count integer;
  v_existing_count integer;
  v_message_count integer;
  v_message_id uuid;
  v_message ci_media_private.e5_messages%rowtype;
  v_media jsonb;
begin
  if left(btrim(coalesce(p_client_id,'')),120) like '0v:%' then raise exception 'media_reserved_client_id'; end if;
  if jsonb_typeof(p_assets) is distinct from 'array' then
    raise exception 'media_assets_required';
  end if;

  select coalesce(
    jsonb_agg(
      case
        when elem ? 'kind' then elem
        else elem || jsonb_build_object('kind','image')
      end
      order by ord
    ),
    '[]'::jsonb
  )
  into v_assets
  from jsonb_array_elements(p_assets) with ordinality as x(elem,ord);

  v_count := jsonb_array_length(v_assets);
  if v_count < 1 then raise exception 'media_assets_required'; end if;

  select count(*)
  into v_existing_count
  from jsonb_array_elements(v_assets) with ordinality as x(elem,ord)
  join ci_media_private.e5_assets a
    on a.id = nullif(elem->>'id','')::uuid;

  if v_existing_count > 0 then
    if v_existing_count <> v_count then
      raise exception 'media_asset_conflict';
    end if;

    if exists(
      select 1
      from jsonb_array_elements(v_assets) with ordinality as x(elem,ord)
      join ci_media_private.e5_assets a
        on a.id = nullif(elem->>'id','')::uuid
      where a.owner_account_id is distinct from v_me
         or a.conversation_id is distinct from p_conversation_id
         or a.kind is distinct from lower(btrim(coalesce(elem->>'kind','image')))
         or a.file_name is distinct from (
           case
             when lower(btrim(coalesce(elem->>'kind','image')))='file'
             then nullif(left(btrim(coalesce(elem->>'file_name','')),255),'')
             else null
           end
         )
         or a.storage_key is distinct from btrim(coalesce(elem->>'storage_key',''))
         or a.mime_type is distinct from split_part(lower(btrim(coalesce(elem->>'mime_type',''))),';',1)
         or a.size_bytes is distinct from coalesce(nullif(elem->>'size_bytes','')::bigint,0)
         or a.sort_index is distinct from coalesce(nullif(elem->>'sort_index','')::integer,(ord-1)::integer)
         or (
           a.kind='audio'
           and a.duration_ms is distinct from nullif(elem->>'duration_ms','')::integer
         )
         or (
           a.kind='image'
           and (
             a.content_hash is distinct from nullif(lower(btrim(coalesce(elem->>'content_hash',''))),'')
             or a.width_px is distinct from nullif(elem->>'width_px','')::integer
             or a.height_px is distinct from nullif(elem->>'height_px','')::integer
           )
         )
    ) then
      raise exception 'media_asset_conflict';
    end if;

    select count(distinct a.message_id), min(a.message_id::text)::uuid
    into v_message_count,v_message_id
    from jsonb_array_elements(v_assets) as x(elem)
    join ci_media_private.e5_assets a
      on a.id = nullif(elem->>'id','')::uuid;

    if v_message_count <> 1 or v_message_id is null then
      raise exception 'media_asset_conflict';
    end if;

    select * into v_message
    from ci_media_private.e5_messages m
    where m.id=v_message_id;

    if not found
       or v_message.client_id like '0v:%'
       or v_message.sender_account_id is distinct from v_me
       or v_message.conversation_id is distinct from p_conversation_id
    then
      raise exception 'media_asset_conflict';
    end if;

    select jsonb_agg(
      jsonb_build_object(
        'id',a.id,
        'conversation_id',a.conversation_id,
        'message_id',a.message_id,
        'owner_account_id',a.owner_account_id,
        'kind',a.kind,
        'file_name',a.file_name,
        'mime_type',a.mime_type,
        'size_bytes',a.size_bytes,
        'duration_ms',a.duration_ms,
        'storage_key',a.storage_key,
        'content_hash',a.content_hash,
        'width_px',a.width_px,
        'height_px',a.height_px,
        'sort_index',a.sort_index,
        'created_at',a.created_at,
        'updated_at',a.updated_at,
        'deleted_at',a.deleted_at,
        'version',a.version
      )
      order by ord
    )
    into v_media
    from jsonb_array_elements(v_assets) with ordinality as x(elem,ord)
    join ci_media_private.e5_assets a
      on a.id = nullif(elem->>'id','')::uuid;

    return jsonb_build_object(
      'idempotent_reuse',true,
      'message',jsonb_build_object(
        'id',v_message.id,
        'conversation_id',v_message.conversation_id,
        'sender_account_id',v_message.sender_account_id,
        'client_id',v_message.client_id,
        'body',v_message.body,
        'created_at',v_message.created_at,
        'updated_at',v_message.updated_at,
        'deleted_at',v_message.deleted_at,
        'version',v_message.version
      ),
      'media',coalesce(v_media,'[]'::jsonb)
    );
  end if;

  return ci_media_private.e5_legacy_assets_send(
    p_app_session_id,
    p_conversation_id,
    p_client_id,
    p_body,
    v_assets
  );
end;
$function$;


-- MEDIA-SEND-01 E5: private ticket/commit candidate, NOT APPLIED.
-- Requires resolver f8a5699 and canonical core 4dd0091. No new public RPC.
-- Reserve/attestation service and immutable upload policy are NOT implemented.
-- Only the trusted owner may populate tickets/proofs after verifying actual bytes.
-- Do not grant browsers access or deploy this proposal as a standalone migration.
CREATE TABLE ci_media_private.media_0v_ticket_e5 (
 actor uuid NOT NULL,
 client_id text NOT NULL CHECK(client_id ~ '^0v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
 auth_session_id uuid NOT NULL, auth_user_id uuid NOT NULL,
 room uuid NOT NULL, contact_id uuid NOT NULL,
 actor_version integer NOT NULL, contact_version integer NOT NULL,
 body text NOT NULL CHECK(body=btrim(body) AND char_length(body)<=8000),
 manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='array' AND jsonb_array_length(manifest) BETWEEN 1 AND 8),
 expires_at timestamptz NOT NULL,
 proof jsonb, receipt jsonb,
 PRIMARY KEY(actor,client_id)
);
ALTER TABLE ci_media_private.media_0v_ticket_e5 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ci_media_private.media_0v_ticket_e5 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION ci_media_private.commit_0v_media_e5(p_room uuid,p_client_id text,p_body text,p_manifest jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO ''
AS $commit$
DECLARE
 scope record;
 t ci_media_private.media_0v_ticket_e5%rowtype;
 result jsonb;
 a jsonb; p jsonb; ord bigint;
 seen uuid[] := '{}';
 asset_id uuid; m_id uuid; stored_count bigint;
 actor_revision integer; contact_revision integer;
BEGIN
 SELECT * INTO STRICT scope FROM ci_media_private.resolve_0v_media_admin(p_room);
 IF p_client_id IS NULL OR p_client_id !~ '^0v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 OR p_body IS NULL OR p_body<>btrim(p_body) OR char_length(p_body)>8000
 OR jsonb_typeof(p_manifest) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'media_invalid_request'; END IF;
 IF jsonb_array_length(p_manifest) NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'media_invalid_count'; END IF;

 -- Resolver holds the actual account/session/contact/room rows locked.
 -- Existing account versions are conservative revision fences; unrelated
 -- account edits may invalidate a ticket. Do not silently rebind one.
 SELECT version INTO STRICT actor_revision FROM ci_media_private.e5_accounts WHERE id=scope.account_id;
 SELECT version INTO STRICT contact_revision FROM ci_media_private.e5_accounts WHERE id=scope.contact_id;
 SELECT * INTO STRICT t FROM ci_media_private.media_0v_ticket_e5
 WHERE actor=scope.account_id AND client_id=p_client_id FOR UPDATE;
 IF t.auth_session_id IS DISTINCT FROM scope.auth_session_id
 OR t.auth_user_id IS DISTINCT FROM auth.uid()
 OR t.room IS DISTINCT FROM p_room OR t.contact_id IS DISTINCT FROM scope.contact_id
 OR t.actor_version IS DISTINCT FROM actor_revision OR t.contact_version IS DISTINCT FROM contact_revision
 OR t.body IS DISTINCT FROM p_body OR t.manifest IS DISTINCT FROM p_manifest
 THEN RAISE EXCEPTION 'media_ticket_scope_or_manifest_conflict'; END IF;
 IF t.receipt IS NULL AND t.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'media_ticket_expired'; END IF;
 IF jsonb_typeof(t.proof) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'media_proof_required'; END IF;
 IF jsonb_array_length(t.proof)<>jsonb_array_length(p_manifest) THEN RAISE EXCEPTION 'media_proof_count'; END IF;

 -- Each proof must be derived by the trusted byte verifier from the exact
 -- object version; storage metadata alone does not establish a digest.
 FOR a,ord IN SELECT value,ordinality FROM jsonb_array_elements(p_manifest) WITH ORDINALITY LOOP
  p:=t.proof->((ord-1)::int);
  asset_id:=(a->>'id')::uuid;
  IF asset_id IS NULL OR asset_id=ANY(seen) OR (a->>'kind') IS DISTINCT FROM 'image'
  OR (a->>'storage_key') IS DISTINCT FROM (scope.account_id::text||'/'||p_room::text||'/'||asset_id::text)
  OR coalesce(a->>'mime_type','') NOT IN ('image/jpeg','image/png')
  OR coalesce(a->>'content_hash','') !~ '^[0-9a-f]{64}$'
  OR coalesce(a->>'size_bytes','') !~ '^[0-9]{1,8}$'
  OR coalesce(a->>'width_px','') !~ '^[0-9]{1,4}$'
  OR coalesce(a->>'height_px','') !~ '^[0-9]{1,4}$'
  OR (a->>'sort_index') IS DISTINCT FROM (ord-1)::text
  THEN RAISE EXCEPTION 'media_invalid_manifest'; END IF;
  IF (a->>'size_bytes')::bigint NOT BETWEEN 1 AND 15728640
  OR (a->>'width_px')::int NOT BETWEEN 1 AND 4096
  OR (a->>'height_px')::int NOT BETWEEN 1 AND 4096
  OR (a->>'width_px')::bigint*(a->>'height_px')::bigint>4000000
  OR jsonb_typeof(p) IS DISTINCT FROM 'object'
  OR NOT (p @> jsonb_build_object('storage_key',a->'storage_key','content_hash',a->'content_hash','size_bytes',a->'size_bytes','mime_type',a->'mime_type','width_px',a->'width_px','height_px',a->'height_px'))
  OR coalesce(p->>'object_version','') IN ('','pending')
  THEN RAISE EXCEPTION 'media_proof_mismatch'; END IF;
  seen:=array_append(seen,asset_id);
  PERFORM 1 FROM storage.objects o
  WHERE o.id=(p->>'object_id')::uuid AND o.bucket_id='ci-media-e5'
  AND o.name=a->>'storage_key' AND o.owner_id=auth.uid()::text
  AND o.version=p->>'object_version' AND (to_jsonb(o)->>'archived_at') is null AND not coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false)
  AND split_part(lower(coalesce(o.metadata->>'mimetype','')),';',1)=a->>'mime_type'
  AND coalesce((o.metadata->>'size')::bigint,(o.metadata->>'contentLength')::bigint,0)=(a->>'size_bytes')::bigint
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'media_object_version_conflict'; END IF;
 END LOOP;
 PERFORM 1 FROM ci_media_private.resolve_0v_media_admin(p_room);
 IF t.receipt IS NULL THEN
  IF t.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'media_ticket_expired'; END IF;
  result:=ci_media_private.media_assets_send_core_e5(scope.account_id,p_room,p_client_id,p_body,p_manifest,true);
 ELSE
  result:=t.receipt;
 END IF;

 -- Canonical read and receipt persistence are in the same transaction.
 -- No second message/asset insert and no manually duplicated outbox event.
 m_id:=(result->'message'->>'id')::uuid;
 PERFORM 1 FROM ci_media_private.e5_messages m WHERE m.id=m_id
 AND m.sender_account_id=scope.account_id AND m.conversation_id=p_room
 AND m.client_id=p_client_id AND m.body=p_body AND m.deleted_at IS NULL
 AND to_jsonb(m) @> (result->'message') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'media_receipt_message_conflict'; END IF;
 PERFORM 1 FROM ci_media_private.e5_assets ma WHERE ma.message_id=m_id FOR SHARE;
 SELECT count(*) INTO stored_count FROM ci_media_private.e5_assets ma WHERE ma.message_id=m_id;
 IF stored_count<>jsonb_array_length(p_manifest) OR jsonb_typeof(result->'media') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'media_receipt_count_conflict'; END IF;
 IF jsonb_array_length(result->'media')<>stored_count THEN RAISE EXCEPTION 'media_receipt_count_conflict'; END IF;
 FOR a,ord IN SELECT value,ordinality FROM jsonb_array_elements(p_manifest) WITH ORDINALITY LOOP
  p:=result->'media'->((ord-1)::int);
  IF (p @> a) IS DISTINCT FROM true THEN RAISE EXCEPTION 'media_receipt_manifest_conflict'; END IF;
  PERFORM 1 FROM ci_media_private.e5_assets ma WHERE ma.id=(a->>'id')::uuid
  AND ma.message_id=m_id AND ma.owner_account_id=scope.account_id AND ma.conversation_id=p_room
  AND ma.deleted_at IS NULL AND to_jsonb(ma) @> p FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'media_receipt_asset_conflict'; END IF;
 END LOOP;
 IF t.receipt IS NULL THEN
  UPDATE ci_media_private.media_0v_ticket_e5 SET receipt=result WHERE actor=scope.account_id AND client_id=p_client_id;
 END IF;
 RETURN result;
END;
$commit$;
REVOKE ALL ON FUNCTION ci_media_private.commit_0v_media_e5(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
-- Pending: prove trusted reserve and attestation provenance, immutable object
-- lifecycle, same-key concurrent replay, conflicting/deleted receipt rejection,
-- legacy wrapper privileges and trigger parity on production-shaped staging.
-- No production migration, no grants, no KB4 or bank/ledger changes.

revoke all on function ci_media_private.e5_legacy_assets_send(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
revoke all on function ci_media_private.e5_legacy_images_send(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
""")
# E6 private reserve/attest candidate from CHAT 4598f50, remapped only for local stack.
sql("""
-- MEDIA-SEND-01 E6 — private reserve and verified-proof persistence, NOT APPLIED.
-- Reuse E5 authority, ticket and canonical writer. No new writer, public
-- endpoint, grant, Storage policy or production migration. Trusted transport
-- must authenticate the original caller and verify actual bytes before attest.
CREATE FUNCTION ci_media_private.reserve_0v_media_e6(p_room uuid,p_client_id text,p_body text,p_manifest jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $reserve_e6$
DECLARE
 s record; t ci_media_private.media_0v_ticket_e5%rowtype;
 av integer; cv integer; a jsonb; ord bigint; aid uuid; seen uuid[] := '{}';
BEGIN
 SELECT * INTO STRICT s FROM ci_media_private.resolve_0v_media_admin(p_room);
 IF p_client_id IS NULL OR p_client_id !~ '^0v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        call="ci_media_private.reserve_0v_media_e6("+",".join(map(q,(e5_room,client,body,json.dumps(manifest))))+")"
        stmt+="perform "+call+"; "
        # Exact same-key reserve must preserve one ticket and its original expiry.
        stmt+="if "+call+" is distinct from "+call+" then raise exception 'reserve_replay_changed'; end if; "
        conflict="ci_media_private.reserve_0v_media_e6("+",".join(map(q,(e5_room,client,body+" changed",json.dumps(manifest))))+")"
        stmt+="begin perform "+conflict+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>'media_ticket_scope_or_manifest_conflict' then raise; end if; end; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        call="ci_media_private.attest_0v_media_e6("+",".join(map(q,(e5_room,client,body,json.dumps(manifest),json.dumps(proofs))))+")"
        changed=[dict(p) for p in proofs]; changed[0]["object_version"]="changed"
        bad="ci_media_private.attest_0v_media_e6("+",".join(map(q,(e5_room,client,body,json.dumps(manifest),json.dumps(changed))))+")"
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin begin perform "+bad+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>'media_object_version_conflict' then raise; end if; end; perform "+call+"; perform "+call+"; begin perform "+bad+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>'media_proof_conflict' then raise; end if; end; end $attest$; commit;")
        print("LOCAL E6 RESERVE/ATTEST PASS n="+str(len(manifest)),flush=True)
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

 OR p_body IS NULL OR p_body<>btrim(p_body) OR char_length(p_body)>8000
 OR jsonb_typeof(p_manifest) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'media_invalid_request'; END IF;
 IF jsonb_array_length(p_manifest) NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'media_invalid_count'; END IF;
 FOR a,ord IN SELECT value,ordinality FROM jsonb_array_elements(p_manifest) WITH ORDINALITY LOOP
  IF jsonb_typeof(a) IS DISTINCT FROM 'object'
  OR coalesce(a->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR (a->>'kind') IS DISTINCT FROM 'image'
  OR coalesce(a->>'mime_type','') NOT IN ('image/jpeg','image/png')
  OR coalesce(a->>'content_hash','') !~ '^[0-9a-f]{64}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR jsonb_typeof(a->'size_bytes') IS DISTINCT FROM 'number'
  OR jsonb_typeof(a->'width_px') IS DISTINCT FROM 'number'
  OR jsonb_typeof(a->'height_px') IS DISTINCT FROM 'number'
  OR jsonb_typeof(a->'sort_index') IS DISTINCT FROM 'number'
  OR coalesce(a->>'size_bytes','') !~ '^[0-9]{1,8}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR coalesce(a->>'width_px','') !~ '^[0-9]{1,4}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR coalesce(a->>'height_px','') !~ '^[0-9]{1,4}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR (a->>'sort_index') IS DISTINCT FROM (ord-1)::text
  THEN RAISE EXCEPTION 'media_invalid_manifest'; END IF;
  aid:=(a->>'id')::uuid;
  IF aid=ANY(seen) OR (a->>'storage_key') IS DISTINCT FROM (s.account_id::text||'/'||p_room::text||'/'||aid::text)
  OR (a->>'size_bytes')::bigint NOT BETWEEN 1 AND 15728640
  OR (a->>'width_px')::int NOT BETWEEN 1 AND 4096 OR (a->>'height_px')::int NOT BETWEEN 1 AND 4096
  OR (a->>'width_px')::bigint*(a->>'height_px')::bigint>4000000
  THEN RAISE EXCEPTION 'media_invalid_manifest'; END IF;
  seen:=array_append(seen,aid);
 END LOOP;
 SELECT version INTO STRICT av FROM ci_media_private.e5_accounts WHERE id=s.account_id;
 SELECT version INTO STRICT cv FROM ci_media_private.e5_accounts WHERE id=s.contact_id;
 INSERT INTO ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at)
 VALUES(s.account_id,p_client_id,s.auth_session_id,auth.uid(),p_room,s.contact_id,av,cv,p_body,p_manifest,clock_timestamp()+interval '15 minutes')
 ON CONFLICT(actor,client_id) DO NOTHING;
 SELECT * INTO STRICT t FROM ci_media_private.media_0v_ticket_e5 WHERE actor=s.account_id AND client_id=p_client_id FOR UPDATE;
 IF t.auth_session_id IS DISTINCT FROM s.auth_session_id OR t.auth_user_id IS DISTINCT FROM auth.uid()
 OR t.room IS DISTINCT FROM p_room OR t.contact_id IS DISTINCT FROM s.contact_id
 OR t.actor_version IS DISTINCT FROM av OR t.contact_version IS DISTINCT FROM cv
 OR t.body IS DISTINCT FROM p_body OR t.manifest IS DISTINCT FROM p_manifest
 THEN RAISE EXCEPTION 'media_ticket_scope_or_manifest_conflict'; END IF;
 IF t.receipt IS NULL AND t.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'media_ticket_expired'; END IF;
 RETURN jsonb_build_object('state',CASE WHEN t.receipt IS NOT NULL THEN 'committed' WHEN t.proof IS NOT NULL THEN 'verified' ELSE 'pending' END,'expires_at',t.expires_at);
END;
$reserve_e6$;
REVOKE ALL ON FUNCTION ci_media_private.reserve_0v_media_e6(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION ci_media_private.attest_0v_media_e6(p_room uuid,p_client_id text,p_body text,p_manifest jsonb,p_proof jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $attest_e6$
DECLARE
 s record; t ci_media_private.media_0v_ticket_e5%rowtype; a jsonb; p jsonb; ord bigint;
BEGIN
 SELECT * INTO STRICT s FROM ci_media_private.resolve_0v_media_admin(p_room);
 -- Never create a missing ticket through the attestation operation.
 SELECT * INTO STRICT t FROM ci_media_private.media_0v_ticket_e5 WHERE actor=s.account_id AND client_id=p_client_id FOR UPDATE;
 IF t.auth_session_id IS DISTINCT FROM s.auth_session_id OR t.auth_user_id IS DISTINCT FROM auth.uid()
 OR t.room IS DISTINCT FROM p_room OR t.contact_id IS DISTINCT FROM s.contact_id
 OR t.actor_version IS DISTINCT FROM (SELECT version FROM ci_media_private.e5_accounts WHERE id=s.account_id)
 OR t.contact_version IS DISTINCT FROM (SELECT version FROM ci_media_private.e5_accounts WHERE id=s.contact_id)
 OR t.body IS DISTINCT FROM p_body OR t.manifest IS DISTINCT FROM p_manifest
 THEN RAISE EXCEPTION 'media_ticket_scope_or_manifest_conflict'; END IF;
 IF t.receipt IS NOT NULL THEN RAISE EXCEPTION 'media_already_committed'; END IF;
 IF t.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'media_ticket_expired'; END IF;
 IF jsonb_typeof(p_proof) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'media_proof_required'; END IF;
 IF jsonb_array_length(p_proof)<>jsonb_array_length(t.manifest) THEN RAISE EXCEPTION 'media_proof_count'; END IF;
 IF t.proof IS NOT NULL AND t.proof IS DISTINCT FROM p_proof THEN RAISE EXCEPTION 'media_proof_conflict'; END IF;
 FOR a,ord IN SELECT value,ordinality FROM jsonb_array_elements(t.manifest) WITH ORDINALITY LOOP
  p:=p_proof->((ord-1)::int);
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
  OR (p @> jsonb_build_object('storage_key',a->'storage_key','content_hash',a->'content_hash','size_bytes',a->'size_bytes','mime_type',a->'mime_type','width_px',a->'width_px','height_px',a->'height_px')) IS DISTINCT FROM true
  OR coalesce(p->>'object_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)

  OR coalesce(p->>'object_version','') IN ('','pending')
  THEN RAISE EXCEPTION 'media_proof_mismatch'; END IF;
  PERFORM 1 FROM storage.objects o WHERE o.id=(p->>'object_id')::uuid
   AND o.bucket_id='ci-media-e5' AND o.name=a->>'storage_key' AND o.owner_id=auth.uid()::text
   AND o.version=p->>'object_version' AND (to_jsonb(o)->>'archived_at') IS NULL AND NOT coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false)
   AND split_part(lower(coalesce(o.metadata->>'mimetype','')),';',1)=a->>'mime_type'
   AND coalesce((o.metadata->>'size')::bigint,(o.metadata->>'contentLength')::bigint,0)=(a->>'size_bytes')::bigint FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'media_object_version_conflict'; END IF;
 END LOOP;
 UPDATE ci_media_private.media_0v_ticket_e5 SET proof=p_proof WHERE actor=s.account_id AND client_id=p_client_id AND proof IS NULL;
END;
$attest_e6$;
REVOKE ALL ON FUNCTION ci_media_private.attest_0v_media_e6(uuid,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
-- No client may call either helper. Actual byte proof must originate from
-- the trusted server, not metadata or client declarations. Storage transport,
-- ticket-bound upload policy, least-privilege service binding and cleanup
-- still require isolated acceptance before any deployment.

""")
for role in ("anon","authenticated"):
    for signature in ("reserve_0v_media_e6(uuid,text,text,jsonb)","attest_0v_media_e6(uuid,text,text,jsonb,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+signature)+",'execute')")=="f"
print("LOCAL E6 PRIVATE ACL PASS",flush=True)
e5_app=str(uuid.uuid4())
sql("insert into ci_media_private.e5_app_session values("+",".join(map(q,(e5_app,e5_admin,e5_verified["session_id"])))+")")
def e5_counts():
    return tuple(int(sql("select count(*) from ci_media_private."+name)) for name in ("e5_messages","e5_assets"))
def e5_make(n):
    manifest=[]; blobs=[]
    for i in range(n):
        aid=str(uuid.uuid4()); mime="image/png" if i%2==0 else "image/jpeg"
        buf=io.BytesIO(); Image.new("RGB",(16+i,24),(20*i,100,150)).save(buf,format="PNG" if i%2==0 else "JPEG")
        blob=buf.getvalue()
        manifest.append(dict(id=aid,kind="image",storage_key="/".join((e5_admin,e5_room,aid)),mime_type=mime,size_bytes=len(blob),content_hash=hashlib.sha256(blob).hexdigest(),width_px=16+i,height_px=24,sort_index=i))
        blobs.append(blob)
    return "0v:"+str(uuid.uuid4()),"E5 strict "+str(n),manifest,blobs
def e5_reserve(batch,legacy=False):
    client,body,manifest,_=batch
    # Single transaction, verified authority, exact ordered ticket and paths.
    stmt="begin; "+e5_context(e5_verified)+" do $reserve$ declare scope record; begin select * into strict scope from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); "
    if not legacy:
        stmt+="insert into ci_media_private.media_0v_ticket_e5(actor,client_id,auth_session_id,auth_user_id,room,contact_id,actor_version,contact_version,body,manifest,expires_at) select scope.account_id,"+q(client)+",scope.auth_session_id,auth.uid(),"+q(e5_room)+",scope.contact_id,a.version,p.version,"+q(body)+","+q(json.dumps(manifest))+",clock_timestamp()+interval '15 minutes' from ci_media_private.e5_accounts a,ci_media_private.e5_accounts p where a.id=scope.account_id and p.id=scope.contact_id; "
    for m in manifest:
        stmt+="insert into public.ci_media_ticket(path,actor,sha,size,mime) values("+",".join(map(q,(m["storage_key"],a,m["content_hash"],m["size_bytes"],m["mime_type"])))+"); "
    sql(stmt+"end $reserve$; commit;")
def e5_attest(batch,legacy=False):
    client,body,manifest,blobs=batch; proofs=[]
    for m,data in zip(manifest,blobs):
        path=m["storage_key"]
        req("/storage/v1/object/ci-media-e5/"+path,a2,"POST",data,m["mime_type"])
        req("/storage/v1/object/ci-media-e5/"+path,a2,"PUT",data+b"changed",m["mime_type"],deny=True)
        ident="select json_build_object('object_id',id,'object_version',version) from storage.objects where bucket_id='ci-media-e5' and name="+q(path)+" and owner_id="+q(a)
        before=json.loads(sql(ident)); actual=req("/storage/v1/object/authenticated/ci-media-e5/"+path,SERVICE)
        verified=verify_general_image(actual,m["size_bytes"],m["content_hash"],m["mime_type"])
        assert (verified["width"],verified["height"])==(m["width_px"],m["height_px"])
        assert before==json.loads(sql(ident)) and before["object_version"]
        proofs.append(dict(before,**{k:m[k] for k in ("storage_key","content_hash","size_bytes","mime_type","width_px","height_px")}))
    if not legacy:
        sql("begin; "+e5_context(e5_verified)+" do $attest$ begin perform * from ci_media_private.resolve_0v_media_admin("+q(e5_room)+"); update ci_media_private.media_0v_ticket_e5 set proof="+q(json.dumps(proofs))+" where actor="+q(e5_admin)+" and client_id="+q(client)+" and proof is null and receipt is null; if not found then raise exception 'proof_conflict'; end if; end $attest$; commit;")
def e5_call(batch,legacy=False):
    client,body,manifest,_=batch
    fn="ci_media_private.e5_legacy_images_send" if legacy else "ci_media_private.commit_0v_media_e5"
    args=([e5_app] if legacy else [])+[e5_room,client,body,json.dumps(manifest)]
    return fn+"("+",".join(map(q,args))+")"
def e5_send(batch,legacy=False):
    return json.loads(sql("begin; "+e5_context(e5_verified)+"select "+e5_call(batch,legacy)+"; commit;"))
def e5_expect(label,batch,error,change="",legacy=False):
    old=e5_counts()
    sql("begin; "+e5_context(e5_verified)+change+" do $negative$ begin perform "+e5_call(batch,legacy)+"; raise exception 'unexpected_success'; exception when raise_exception then if SQLERRM<>"+q(error)+" then raise; end if; end $negative$; rollback;")
    assert e5_counts()==old
    print("LOCAL E5 COMMIT DENIED "+label,flush=True)

# E5 trigger parity subset: nine functions from deployed CHAT read-only metadata,
# with names remapped, no external transport or production tables.
# Bank guard separately reproduced without net.http_post; customer-summary
# dirty triggers and actual Zalo delivery remain outside this fixture.
sql("""
alter table ci_media_private.e5_messages add column reply_to_message_id uuid, add column reply_preview text, add column reply_sender_account_id uuid;
alter table ci_media_private.e5_accounts add column contact_group text;
create table public.ci_e5_sync_events(id bigint generated always as identity primary key,target_account_id uuid not null,entity_type text not null,entity_key text not null,conversation_id uuid not null,op text not null,entity_version int not null,payload jsonb not null);
alter table public.ci_e5_sync_events enable row level security;
revoke all on public.ci_e5_sync_events from public,anon,authenticated;
grant select on public.ci_e5_sync_events to authenticated;
create table ci_media_private.e5_push_outbox(message_id uuid,recipient_account_id uuid,sender_account_id uuid,conversation_id uuid,state text,available_at timestamptz,unique(message_id,recipient_account_id));
create table ci_media_private.e5_zalo_links(chat_account_id uuid primary key,linked_by_account_id uuid,zalo_id text,linked_at timestamptz);
create table ci_media_private.e5_zalo_outbox(chat_message_id uuid,chat_account_id uuid,zalo_id text,direction text,state text,attempt_count int,delivery_part text,created_at timestamptz,updated_at timestamptz);
create unique index e5_zalo_part on ci_media_private.e5_zalo_outbox(chat_message_id,delivery_part) where direction='outbound' and chat_message_id is not null;
create table ci_media_private.e5_bank_probe(media_asset_id uuid primary key);
CREATE OR REPLACE FUNCTION ci_media_private.bump_media_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.message_id,new.storage_key,new.content_hash,new.deleted_at,new.duration_ms,new.size_bytes)
     is distinct from
     row(old.message_id,old.storage_key,old.content_hash,old.deleted_at,old.duration_ms,old.size_bytes) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.bump_message_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if row(new.body,new.deleted_at)
     is distinct from
     row(old.body,old.deleted_at) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_media_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'message_id',new.message_id,
    'owner_account_id',new.owner_account_id,
    'kind',new.kind,
    'file_name',new.file_name,
    'mime_type',new.mime_type,
    'size_bytes',new.size_bytes,
    'duration_ms',new.duration_ms,
    'storage_key',new.storage_key,
    'content_hash',new.content_hash,
    'width_px',new.width_px,
    'height_px',new.height_px,
    'sort_index',new.sort_index,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'media',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_message_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a uuid;
  v_b uuid;
  v_payload jsonb;
  v_op text;
begin
  select c.member_a,c.member_b into v_a,v_b
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;

  if v_a is null or v_b is null then return new; end if;

  v_op := case when new.deleted_at is null then 'upsert' else 'delete' end;
  v_payload := jsonb_build_object(
    'id',new.id,
    'conversation_id',new.conversation_id,
    'sender_account_id',new.sender_account_id,
    'client_id',new.client_id,
    'body',new.body,
    'reply_to_message_id',new.reply_to_message_id,
    'reply_preview',new.reply_preview,
    'reply_sender_account_id',new.reply_sender_account_id,
    'created_at',new.created_at,
    'updated_at',new.updated_at,
    'deleted_at',new.deleted_at,
    'version',new.version
  );

  perform ci_media_private.emit_sync_event(v_a,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  perform ci_media_private.emit_sync_event(v_b,'message',new.id::text,new.conversation_id,v_op,new.version,v_payload);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.emit_sync_event(p_target_account_id uuid, p_entity_type text, p_entity_key text, p_conversation_id uuid, p_op text, p_entity_version integer, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ci_e5_sync_events(
    target_account_id,entity_type,entity_key,conversation_id,op,entity_version,payload
  )
  values(
    p_target_account_id,p_entity_type,p_entity_key,p_conversation_id,p_op,
    greatest(1,coalesce(p_entity_version,1)),coalesce(p_payload,'{}'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_admin_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_recipient_id uuid;
  v_recipient_role text;
begin
  if new.deleted_at is not null then return new; end if;

  select a.role into v_sender_role
  from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_sender_role<>'user' then return new; end if;

  select case
    when c.member_a=new.sender_account_id then c.member_b
    when c.member_b=new.sender_account_id then c.member_a
    else null
  end
  into v_recipient_id
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id;
  if v_recipient_id is null then return new; end if;

  select a.role into v_recipient_role
  from ci_media_private.e5_accounts a
  where a.id=v_recipient_id
    and a.deleted_at is null
    and a.locked_at is null;
  if v_recipient_role<>'admin' then return new; end if;

  insert into ci_media_private.e5_push_outbox(
    message_id,recipient_account_id,sender_account_id,conversation_id,state,available_at
  ) values(
    new.id,v_recipient_id,new.sender_account_id,new.conversation_id,'pending',now()
  )
  on conflict(message_id,recipient_account_id) do nothing;

  return new;
exception when others then
  -- Push is secondary delivery and must never block canonical message insertion.
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_media_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_message ci_media_private.e5_messages%rowtype;
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or new.message_id is null
     or new.kind not in ('image','audio','file') then return new; end if;

  select * into v_message from ci_media_private.e5_messages m
  where m.id=new.message_id and m.deleted_at is null;
  if v_message.id is null then return new; end if;

  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=v_message.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=v_message.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=v_message.conversation_id
    and v_message.sender_account_id in(c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer
    and l.linked_by_account_id=v_message.sender_account_id;
  if v_link.chat_account_id is null or v_message.created_at<v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    v_message.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'media',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.enqueue_zalo_outbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sender_role text;
  v_peer uuid;
  v_peer_role text;
  v_link ci_media_private.e5_zalo_links%rowtype;
begin
  if new.deleted_at is not null or btrim(coalesce(new.body,''))='' then
    return new;
  end if;
  select a.role into v_sender_role from ci_media_private.e5_accounts a
  where a.id=new.sender_account_id and a.deleted_at is null;
  if v_sender_role <> 'admin' then return new; end if;

  select case when c.member_a=new.sender_account_id then c.member_b else c.member_a end
  into v_peer
  from ci_media_private.e5_conversations c
  where c.id=new.conversation_id and new.sender_account_id in (c.member_a,c.member_b);
  if v_peer is null then return new; end if;

  select a.role into v_peer_role from ci_media_private.e5_accounts a
  where a.id=v_peer and a.deleted_at is null;
  if v_peer_role <> 'user' then return new; end if;

  select * into v_link from ci_media_private.e5_zalo_links l
  where l.chat_account_id=v_peer and l.linked_by_account_id=new.sender_account_id;
  if v_link.chat_account_id is null or new.created_at < v_link.linked_at then return new; end if;

  insert into ci_media_private.e5_zalo_outbox(
    chat_message_id,chat_account_id,zalo_id,direction,state,attempt_count,
    delivery_part,created_at,updated_at
  ) values(
    new.id,v_peer,v_link.zalo_id,'outbound','pending',0,
    'text',now(),now()
  )
  on conflict(chat_message_id,delivery_part)
    where direction='outbound' and chat_message_id is not null
  do nothing;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION ci_media_private.taphoa_order_image_only_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.deleted_at IS NULL
   AND NEW.client_id ~ '^taphoa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(order|order-edit|deliver|staff-order)$'
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_accounts a
       WHERE a.id=NEW.sender_account_id AND a.role='admin'
         AND a.deleted_at IS NULL AND a.locked_at IS NULL)
   AND EXISTS(SELECT 1 FROM ci_media_private.e5_conversations c
       WHERE c.id=NEW.conversation_id
         AND (c.member_a=NEW.sender_account_id OR c.member_b=NEW.sender_account_id))
 THEN
   NEW.body:='';
 END IF;
 RETURN NEW;
END;
$function$;
create function ci_media_private.e5_bank_guard_probe() returns trigger language plpgsql set search_path='' as $bank$
declare sender uuid;
begin
 if new.kind<>'image' or new.deleted_at is not null or new.message_id is null then return new; end if;
 select m.sender_account_id into sender from ci_media_private.e5_messages m join ci_media_private.e5_accounts a on a.id=m.sender_account_id
 where m.id=new.message_id and m.deleted_at is null and m.sender_account_id=new.owner_account_id and a.role='user' and a.contact_group='customer' and a.deleted_at is null and a.locked_at is null;
 if sender is not null then insert into ci_media_private.e5_bank_probe values(new.id) on conflict do nothing; end if;
 return new;
end;$bank$;
create trigger v21_messages_bump_version_trg before update on ci_media_private.e5_messages for each row execute function ci_media_private.bump_message_version();
create trigger v21_media_assets_bump_version_trg before update on ci_media_private.e5_assets for each row execute function ci_media_private.bump_media_version();
create trigger v21_messages_emit_sync_trg after insert or update on ci_media_private.e5_messages for each row execute function ci_media_private.emit_message_sync();
create trigger v21_media_assets_emit_sync_trg after insert or update on ci_media_private.e5_assets for each row execute function ci_media_private.emit_media_sync();
create trigger v21_admin_push_enqueue_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_admin_push();
create trigger v21_messages_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_messages for each row execute function ci_media_private.enqueue_zalo_outbound();
create trigger v21_media_assets_enqueue_zalo_outbound_trg after insert on ci_media_private.e5_assets for each row execute function ci_media_private.enqueue_zalo_media_outbound();
create trigger taphoa_order_image_only_before_insert before insert on ci_media_private.e5_messages for each row execute function ci_media_private.taphoa_order_image_only_message();
create trigger e5_bank_probe after insert on ci_media_private.e5_assets for each row execute function ci_media_private.e5_bank_guard_probe();
alter publication supabase_realtime add table public.ci_e5_sync_events;
""")
sql("insert into ci_media_private.e5_zalo_links values("+",".join(map(q,(e5_contact,e5_admin,"synthetic-zalo")))+",clock_timestamp()-interval '1 day'); update ci_media_private.e5_accounts set contact_group='customer' where id="+q(e5_contact))
sql("create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using ((target_account_id="+q(e5_admin)+" and auth.uid()="+q(a)+") or (target_account_id="+q(e5_contact)+" and auth.uid()="+q(b)+"))")
# Check all entry-point grants, including absence of private schema usage.
for role in ("anon","authenticated"):
    for fn in ("resolve_0v_media_admin(uuid)","media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)","commit_0v_media_e5(uuid,text,text,jsonb)"):
        assert sql("select has_function_privilege("+q(role)+","+q("ci_media_private."+fn)+",'execute')")=="f"
    assert sql("select has_schema_privilege("+q(role)+",'ci_media_private','usage')")=="f"
    assert sql("select has_table_privilege("+q(role)+",'ci_media_private.media_0v_ticket_e5','insert,update,delete')")=="f"
print("LOCAL E5 PRIVATE ACL PASS",flush=True)
def e5_effect_counts():
    return tuple(int(sql("select count(*) from "+table)) for table in ("public.ci_e5_sync_events","ci_media_private.e5_zalo_outbox","ci_media_private.e5_push_outbox","ci_media_private.e5_bank_probe"))

e5_paths=[]
try:
    for n in range(1,9):
        batch=e5_make(n); e5_reserve(batch); e5_paths.extend(m["storage_key"] for m in batch[2])
        e5_expect("unverified-"+str(n),batch,"media_proof_required")
        e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
        with ThreadPoolExecutor(max_workers=2) as ex:
            first,second=list(ex.map(lambda _:e5_send(batch),range(2)))
        assert first==second and e5_counts()==(before[0]+1,before[1]+n)
        assert e5_effect_counts()==(effects[0]+2*(n+1),effects[1]+2,effects[2],effects[3])
        for token,target in ((a2,e5_admin),(b2,e5_contact)):
            events=js("/rest/v1/ci_e5_sync_events?conversation_id=eq."+e5_room,token)
            assert all(e["target_account_id"]==target for e in events)
            current=[e for e in events if e["entity_key"] in [first["message"]["id"]]+[m["id"] for m in first["media"]]]
            assert len(current)==n+1 and sum(e["entity_type"]=="message" for e in current)==1
            assert sum(e["entity_type"]=="media" for e in current)==n
        print("LOCAL E5 TRIGGER SUBSET PASS n="+str(n)+" two targets, zero duplicate sync/outbox/push/bank",flush=True)
        assert first["message"]["client_id"]==batch[0] and first["message"]["body"]==batch[1]
        assert [m["id"] for m in first["media"]]==[m["id"] for m in batch[2]]
        e5_expect("changed-body", (batch[0],batch[1]+" changed",batch[2],batch[3]),"media_ticket_scope_or_manifest_conflict")
        if n==8:
            e5_expect("wrong-version",batch,"media_object_version_conflict",change="update ci_media_private.media_0v_ticket_e5 set proof=jsonb_set(proof,'{0,object_version}',to_jsonb('changed'::text)) where client_id="+q(batch[0])+";")
            e5_expect("revision-changed",batch,"media_ticket_scope_or_manifest_conflict",change="update ci_media_private.e5_accounts set version=version+1 where id="+q(e5_contact)+";")
            e5_expect("deleted-message",batch,"media_receipt_message_conflict",change="update ci_media_private.e5_messages set deleted_at=now() where client_id="+q(batch[0])+";")
            e5_expect("legacy-reserved-key",batch,"media_reserved_client_id",legacy=True)
        print("LOCAL E5 SHARED WRITER PASS n="+str(n)+" exact concurrent receipt",flush=True)
    raw=e5_make(2); legacy=(str(uuid.uuid4()),"E5 legacy",raw[2],raw[3])
    e5_reserve(legacy,legacy=True); e5_paths.extend(m["storage_key"] for m in legacy[2]); e5_attest(legacy,legacy=True)
    before=e5_counts(); first=e5_send(legacy,True); retry=e5_send(legacy,True)
    assert first["message"]==retry["message"] and first["media"]==retry["media"] and e5_counts()==(before[0]+1,before[1]+2)
    print("LOCAL E5 LEGACY IMAGE WRAPPER PASS exact replay",flush=True)
finally:
    if e5_paths: req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 STORAGE CLEANUP PASS",flush=True)

# E5 browser integration: reuse the unchanged 0v runtime and its existing
# local browser harness, but consume actual per-target canonical sync rows.
# This is an event-backed local read adapter, not the production RPC owner.
sql("""
drop policy ci_e5_read on public.ci_e5_sync_events;
create policy ci_e5_read on public.ci_e5_sync_events for select to authenticated using (
 exists(select 1 from public.ci_media_member where actor=auth.uid())
 and ((target_account_id='ADMIN_PLACEHOLDER'::uuid and auth.uid()='AUTH_A_PLACEHOLDER'::uuid)
 or (target_account_id='CONTACT_PLACEHOLDER'::uuid and auth.uid()='AUTH_B_PLACEHOLDER'::uuid)));
create policy ci_e5_storage_read on storage.objects for select to authenticated using (
 bucket_id='ci-media-e5' and exists(select 1 from public.ci_e5_sync_events e where e.entity_type='media' and e.op='upsert' and e.payload->>'storage_key'=name));
notify pgrst,'reload schema';
""".replace("ADMIN_PLACEHOLDER",e5_admin).replace("AUTH_A_PLACEHOLDER",a).replace("CONTACT_PLACEHOLDER",e5_contact).replace("AUTH_B_PLACEHOLDER",b))
e5_browser_path=root/"tests"/"media-send-e5-generated.cjs"
assert not e5_browser_path.exists()
e5_browser_path.write_text(r"""// Isolated runtime integration, not the production SDK or a production deployment.
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),readline=require('node:readline');
const origin='http://127.0.0.1:54321',entry=origin+'/ci-0v/';
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
async function read(){const r=await input.next();assert(!r.done,'fixture protocol ended');return JSON.parse(r.value)}
async function ask(action,engine,proof){console.log(JSON.stringify({action,engine,...(proof?{proof}:{})}));return read()}
const html=fs.readFileSync('index.html','utf8');
// An empty room has no last-message timestamp. 1970 is rejected by the unchanged TimeAPI (1976–2099).
assert(html.includes("s<'1976-01-01'||s>'2099-12-31'"));
const room='30000000-0000-4000-8000-000000000001';
// All membership, message, manifest, asset and file reads are real authenticated
// local HTTP calls. Only the legacy RPC response shape and room label are adapters.
function adapter(conf){
 const {key,token,account,authUser,peer,room,label,origin}=conf;
 const f=window.__localStage={downloads:0,bytes:0,events:0,ready:false,errors:0,trace:[],rpc:[],auth:[]};
 const headers={apikey:key,Authorization:'Bearer '+token};
 const fetchLocal=async(path,blob=false)=>{
  if(!/^\/(auth|rest|storage)\/v1\//.test(path))throw Error('non-local request');
  const family=path.split('?')[0].split('/').slice(1,4).join('/');
  let r;try{r=await fetch(origin+path,{headers,cache:'no-store',redirect:'error'})}catch(e){f.trace.push({family,error:e?.name||'network'});throw e}
  f.trace.push({family,status:r.status});
  if(!r.ok)throw {code:String(r.status),message:'local service denied',statusCode:String(r.status)};
  return blob?r.blob():r.json();
 };
 const member=async()=>{const rows=await fetchLocal('/rest/v1/ci_media_member?select=actor&actor=eq.'+authUser);return rows.length===1&&rows[0].actor===authUser};
 const user=async()=>{const u=await fetchLocal('/auth/v1/user');if(u.id!==authUser)throw Error('wrong identity');return u};
 const wrap=async(fn,tag='operation')=>{try{const data=await fn();f.auth.push({tag,ok:true,...(tag==='factors'?{verified:data.totp.filter(x=>x.status==='verified').length}:tag==='aal'?{level:data.currentLevel}:{})});return {data,error:null}}catch(e){f.auth.push({tag,ok:false,code:String(e?.code||e?.name||'error').slice(0,30)});return {data:null,error:e}}};
 const syncRows=()=>fetchLocal('/rest/v1/ci_e5_sync_events?conversation_id=eq.'+room+'&order=id.asc');
 const messageRows=async()=> (await syncRows()).filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.payload);
 async function thread(){if(!await member())throw {code:'42501',message:'permission denied'};return await messageRows()}
 async function assets(){
  if(!await member())throw {code:'42501',message:'permission denied'};
  const rows=await syncRows(), ids=new Set(rows.filter(e=>e.entity_type==='message'&&e.op==='upsert'&&e.payload.body===label).map(e=>e.entity_key));
  return rows.filter(e=>e.entity_type==='media'&&e.op==='upsert'&&ids.has(e.payload.message_id)).map(e=>e.payload).sort((a,b)=>a.sort_index-b.sort_index);
 }
 const info=path=>fetchLocal('/storage/v1/object/info/authenticated/ci-media-e5/'+path);
 const revision=d=>({etag:d?.metadata?.eTag||d?.metadata?.etag||d?.eTag||d?.etag||'',version:d?.version||''});
 let client;
 window.supabase={createClient:()=>client||=( {
  auth:{onAuthStateChange(){},getSession:()=>wrap(async()=>({session:{user:await user()}}),'session'),mfa:{
   getAuthenticatorAssuranceLevel:()=>wrap(async()=>{await user();const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,'=')));return {currentLevel:c.aal,nextLevel:c.aal}},'aal'),
   listFactors:()=>wrap(async()=>({totp:(await user()).factors.filter(x=>x.factor_type==='totp')}),'factors')
  }},
  channel(){let cb,ws,heartbeat;const topic='realtime:ci-browser-'+account;
   const self={on(type,filter,handler){if(type==='postgres_changes'&&filter.table==='v21_messages')cb=handler;return self},
    subscribe(){ws=new WebSocket(origin.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
     ws.onopen=()=>ws.send(JSON.stringify({topic,event:'phx_join',ref:'1',payload:{config:{broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'ci_e5_sync_events'}]},access_token:token}}));
     ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.event==='system'&&m.payload.status==='ok'&&m.payload.extension==='postgres_changes')f.ready=true;if(m.event==='postgres_changes'){f.events++;cb?.(m.payload)}};
     ws.onerror=()=>{f.errors++};heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'hb'}))},15000);return self},
    close(){clearInterval(heartbeat);ws?.close()}};return self},
  removeChannel(ch){ch?.close()},
  storage:{from(bucket){if(bucket!=='v21-media')throw Error('wrong bucket');return {
   info:path=>wrap(()=>info(path)),download:path=>wrap(async()=>{const b=await fetchLocal('/storage/v1/object/authenticated/ci-media-e5/'+path,true);f.downloads++;f.bytes+=b.size;return b})
  }}},
  rpc:(name,args={})=>wrap(async()=>{f.rpc.push({name,kind:args.p_kind||null});
   if(name==='platform_account_context'){await user();return {allowed:true,account_class:'admin',account_id:account}}
   if(name==='v0_admin_read'){
    if(args.p_kind==='session'){await user();return {account_id:account,role:'admin'}}
    if(args.p_kind==='directory'){
     if(!await member())return {account_id:account,contacts:[]};
     const m=(await messageRows()).at(-1);f.directoryCount=1;return {account_id:account,contacts:[{id:peer,display_name:'Hội thoại staging local',conversation_id:room,contact_group:'other',preview_text:m?.body||'',latest_at:m?new Date(m.created_at).toISOString():null,read_ack_supported:false,unread_count:0,has_unread:false}]}
    }
    if(args.p_kind==='thread'&&args.p_conversation_id===room)return {account_id:account,messages:await thread()};
   }
   if(args.p_conversation_id!==room)throw Error('wrong room');
   if(name==='v0_admin_media')return {account_id:account,assets:await assets()};
   if(name==='v0_admin_media_revisions'){
    const permitted=new Set((await assets()).map(a=>a.storage_key));
    const revisions=[];for(const path of args.p_keys){if(!permitted.has(path))continue;const rev=revision(await info(path));if(!rev.etag&&!rev.version)throw Error('missing storage revision');revisions.push({path,...rev})}
    return {account_id:account,room,revisions};
   }
   if(name==='v0_admin_mark_seen'){if(!await member())throw {code:'42501',message:'permission denied'};return {account_id:account,conversation_id:room,last_read_at:new Date().toISOString(),unread_count:0}}
   throw Error('unexpected fixture RPC');
  },'rpc:'+name+':'+(args.p_kind||''))
 })};
}
(async()=>{
 const {key,tokens,users,accounts,room}=await read();
 for(const engine of [chromium,webkit]){
  const name=engine.name(),label='E5 Browser fixture '+name,browser=await engine.launch(),pages=[];
  try{
   for(let i=0;i<2;i++){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const conf={key,token:tokens[i],account:accounts[i],authUser:users[i],peer:accounts[1-i],room,label,origin};
    const sdk='('+adapter.toString()+')('+JSON.stringify(conf)+');';
    const p=await context.newPage();pages.push(p);const failures=[];p.on('pageerror',e=>failures.push({type:'pageerror',name:e.name,message:String(e.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,180)}));p.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===origin||u.hostname==='cdn.jsdelivr.net')failures.push({type:'requestfailed',family:u.pathname.split('/').slice(1,4).join('/'),error:r.failure()?.errorText})});
    await context.route('**/*',r=>{
     const u=new URL(r.request().url());
     if(u.origin===origin&&u.pathname==='/ci-0v/')return r.fulfill({contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:html});
     if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js')return r.fulfill({contentType:'application/javascript',headers:{'cache-control':'no-store'},body:sdk});
     if(u.origin===origin&&/^\/(auth|rest|storage)\/v1\//.test(u.pathname))return r.continue();
     if(['blob:','data:'].includes(u.protocol))return r.continue();
     return r.abort();
    });
    await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='ws://127.0.0.1:54321'&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close()});
    await p.goto(entry+'?live=1&cachecheck=1&metabatch=1&apicheck=1');
    await p.locator('#contacts').getByText('Hội thoại staging local',{exact:true}).click().catch(async e=>{const d=await p.evaluate(()=>({secure:isSecureContext,live:document.querySelector('#app')?.dataset.liveChat,screen:document.querySelector('#app')?.dataset.screen,hidden:document.querySelector('#app')?.hidden,login:!document.querySelector('#liveLogin')?.hidden,mfa:!document.querySelector('#liveMfa')?.hidden,boot:!document.querySelector('#liveBoot')?.hidden,bootError:!!document.querySelector('[data-boot-error]'),contacts:document.querySelectorAll('#contacts .contact').length,sdk:typeof window.supabase,trace:window.__localStage?{trace:__localStage.trace.slice(-30),auth:__localStage.auth.slice(-30),rpc:__localStage.rpc.slice(-20),directoryCount:__localStage.directoryCount}:null}));console.error('LOCAL BOOT DIAGNOSTIC',name,i,JSON.stringify({d,failures:failures.slice(-12)}));throw e});
    await p.waitForFunction(()=>window.__localStage?.ready&&document.querySelector('#app').dataset.screen==='chat'&&!document.querySelector('#composer').inert,null,{timeout:30000});
   }
   const {message_id}=await ask('commit',name);assert(/^[0-9a-f-]{36}$/.test(message_id));
   const selector='[data-live-message-id="'+message_id+'"]';
   const ready=p=>p.waitForFunction(s=>{const row=document.querySelector(s);return row&&row.querySelectorAll('[data-image-state=ready] img').length===2&&[...row.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)},selector,{timeout:30000});
   const stats=p=>p.evaluate(()=>({events:__localStage.events,downloads:__localStage.downloads,bytes:__localStage.bytes,durable:crmCacheStats().durableHits,writes:crmCacheStats().durableWrites}));
   const proof=[];
   for(const [i,p] of pages.entries()){
    await p.bringToFront();
    await p.waitForFunction(()=>__localStage.events>=3,null,{timeout:30000});
    await ready(p);assert.equal(await p.locator(selector).count(),1);
    await p.waitForFunction(()=>crmCacheStats().durableWrites>=2,null,{timeout:30000});
    const before=await stats(p);assert.equal(before.events,3);assert.equal(before.downloads,2);assert(before.bytes>0);
    await p.waitForFunction(({account,peer})=>{const v=JSON.parse(sessionStorage.getItem('0v.view.v1:'+account)||'null');return v?.screen==='chat'&&v.contact===peer},{account:accounts[i],peer:accounts[1-i]},{timeout:15000});
    const t=Date.now();await p.reload();await ready(p);const after=await stats(p);
    assert.equal(after.downloads,0);assert.equal(after.bytes,0);assert(after.durable>=2);assert.equal(await p.locator(selector).count(),1);
    proof.push({events:before.events,coldDownloads:before.downloads,coldBytes:before.bytes,f5Ms:Date.now()-t,f5Downloads:after.downloads,f5Bytes:after.bytes,durableHits:after.durable});
   }
   assert((await ask('revoke',name)).revoked===true);
   const b=pages[1];await b.bringToFront();
   await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await b.waitForFunction(()=>!document.querySelector('#messages [data-live-message-id]')&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   await b.reload();await b.waitForFunction(()=>document.querySelector('#app').dataset.screen==='contacts'&&!document.querySelector('#contacts .contact'),null,{timeout:30000});
   assert.equal(await b.locator(selector).count(),0);assert.equal((await stats(b)).downloads,0);assert.equal(await pages[0].locator(selector).count(),1);
   assert((await ask('done',name,{sessions:proof,revokedHidden:true,otherSessionUnaffected:true})).ok===true);
  }finally{await browser.close()}
 }
 console.log('FINISH');process.exit(0);
})().catch(e=>{console.error('LOCAL RUNTIME FAIL',e?.name||'Error',String(e?.message||'').replace(/https?:\/\/\S+/g,'[url]').slice(0,300));process.exit(1)});
""")
e5_proc=None; e5_browser_paths=[]; e5_completed=set(); e5_current=None
try:
    subprocess.check_call(["node","--check",str(e5_browser_path)],cwd=root)
    e5_proc=subprocess.Popen(["node",str(e5_browser_path)],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def e5_reply(obj):
        e5_proc.stdin.write(json.dumps(obj)+"\n"); e5_proc.stdin.flush()
    e5_reply(dict(key=KEY,tokens=[a2,b2],users=[a,b],accounts=[e5_admin,e5_contact],room=e5_room))
    e5_commands=queue.Queue()
    def e5_collect():
        for line in e5_proc.stdout: e5_commands.put(line.strip())
        e5_commands.put("EOF")
    threading.Thread(target=e5_collect,daemon=True).start()
    while True:
        line=e5_commands.get(timeout=120)
        if line=="FINISH":break
        if line=="EOF":raise AssertionError("E5 browser exited before FINISH")
        msg=json.loads(line); engine=msg["engine"]; action=msg["action"]
        assert engine in ("chromium","webkit")
        if action=="commit":
            assert e5_current is None and engine not in e5_completed
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            client,_,manifest,blobs=e5_make(2)
            batch=(client,"E5 Browser fixture "+engine,manifest,blobs)
            e5_reserve(batch); e5_browser_paths.extend(m["storage_key"] for m in manifest)
            e5_attest(batch); before=e5_counts(); effects=e5_effect_counts()
            ack=e5_send(batch); assert e5_send(batch)==ack
            assert e5_counts()==(before[0]+1,before[1]+2)
            assert e5_effect_counts()==(effects[0]+6,effects[1]+2,effects[2],effects[3])
            e5_current=engine; e5_reply(dict(message_id=ack["message"]["id"]))
        elif action=="revoke":
            assert e5_current==engine
            sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
            assert js("/rest/v1/ci_e5_sync_events",b2)==[]
            e5_reply(dict(revoked=True))
        elif action=="done":
            assert e5_current==engine and engine not in e5_completed
            e5_completed.add(engine); e5_current=None
            print("LOCAL E5 BROWSER CACHE PASS "+engine+" "+json.dumps(msg["proof"]),flush=True)
            sql("update public.ci_media_member set allowed=true,revision=revision+1")
            e5_reply(dict(ok=True))
        else:raise AssertionError("E5 unexpected browser protocol")
    assert e5_completed=={"chromium","webkit"} and e5_proc.wait(timeout=15)==0
finally:
    if e5_proc is not None and e5_proc.poll() is None:e5_proc.terminate();e5_proc.wait(timeout=10)
    e5_browser_path.unlink(missing_ok=True)
    if e5_browser_paths:req("/storage/v1/object/ci-media-e5",SERVICE,"DELETE",{"prefixes":e5_browser_paths})
    assert sql("select count(*) from storage.objects where bucket_id='ci-media-e5'")=="0"
    print("LOCAL E5 BROWSER STORAGE CLEANUP PASS",flush=True)
