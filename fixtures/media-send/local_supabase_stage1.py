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
sql("insert into ci_media_private.e5_accounts(id,auth_user_id,role) values("+"("+",".join(map(q,(e5_admin,a,"admin")))+"),("+",".join(map(q,(e5_contact,b,"user")))+"); insert into ci_media_private.e5_conversations values("+",".join(map(q,(e5_room,e5_admin,e5_contact)))+")")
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
