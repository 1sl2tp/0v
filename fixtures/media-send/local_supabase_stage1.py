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
        raise AssertionError(f"local API {method} {path.split('/')[1]} status {e.code}") from None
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
create table public.ci_media_message(id uuid primary key default gen_random_uuid(), actor uuid not null, client_id uuid unique not null, body text not null);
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
print("STAGE 1 ONLY: atomic ACK, real Realtime, integrated browser cache/F5 remain pending",flush=True)
