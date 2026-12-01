"""Disposable PostgreSQL + local file bytes integration for Bridge, never a live API."""
import os, json, subprocess, hashlib, tempfile
from pathlib import Path
from dataclasses import replace
from concurrent.futures import ThreadPoolExecutor
from general_batch_bridge import Bridge
from general_batch_owner_contract import expected_assets
from test_general_batch_bridge import setup, Owner
from test_general_batch_owner_contract import uid

# Fixed CI-only connection, not inherited application credentials.
ENV = {**os.environ, "PGHOST":"127.0.0.1","PGPORT":"5432","PGUSER":"postgres",
       "PGDATABASE":"forward_fixture_ci","PGPASSWORD":"fixture_only"}
for k in ("PGSERVICE","PGSERVICEFILE","PGHOSTADDR","PGOPTIONS"):
    ENV.pop(k, None)
def sql(s):
    return subprocess.check_output(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",s],
                                  env=ENV,text=True).strip()
def q(s):
    return "'" + str(s).replace("'","''") + "'"
def counts():
    return tuple(int(sql("select count(*) from media_batch_fixture."+t)) for t in ("message","asset","event"))
def require(condition, message):
    if not condition: raise AssertionError(message)

class PgOwner(Owner):
    def __init__(self, directory, n, offset):
        super().__init__()
        self.root=Path(directory)
        o,b,_=setup(n)
        self.batch=replace(b,client_id="0v:"+uid(offset),
                          images=tuple(replace(a,id=uid(offset+i+1)) for i,a in enumerate(b.images)))
        for old,new in zip(expected_assets(b),expected_assets(self.batch)):
            obj=o.objects[old["storage_key"]]
            path=new["storage_key"]; p=self.root/new["id"]; p.write_bytes(obj["bytes"])
            self.objects[path]={**obj,"path":path,"file":p}
        sql("insert into media_batch_fixture.membership values ("+
            ",".join(map(q,(b.account,b.session,b.room)))+",true) on conflict do nothing")
    def resolve(self,credential,room):
        user,evidence=super().resolve(credential,room)
        allowed=sql("select allowed from media_batch_fixture.membership where actor="+q(self.batch.account)+
                    " and session_id="+q(self.batch.session)+" and room="+q(room))
        evidence["destination_member"]=evidence["destination_member"] and allowed=="t"
        return user,evidence
    def load_exact(self,ticket,path):
        obj=self.objects[path]
        return {**obj,"bytes":obj["file"].read_bytes()}
    def attest(self,ticket):
        # Fixture-only upload + verified inventory. Production must lock immutable
        # Storage version and authority in its actual transaction, not trust this adapter.
        from general_image_verify import verify_general_image
        for a,w in zip(ticket.batch.images,expected_assets(ticket.batch)):
            obj=self.load_exact(ticket,w["storage_key"])
            proof=verify_general_image(obj["bytes"],a.size,a.sha256,a.mime)
            require((proof["width"],proof["height"])==(a.width,a.height),"dimensions")
            vals=(a.id,ticket.batch.account,ticket.batch.session,ticket.batch.room,a.sha256)
            sql("insert into media_batch_fixture.verified values ("+
                ",".join(map(q,vals))+","+str(a.size)+","+q(a.mime)+","+q(obj["version"])+
                ","+str(a.width)+","+str(a.height)+",true)")
    def _ack(self,b,raw):
        # Translate actual committed event values; do not manufacture message IDs.
        mid=raw["message_id"]
        m=dict(id=mid,conversation_id=raw["room"],sender_account_id=raw["account"],
               client_id="0v:"+raw["client_id"],body=raw["body"],deleted_at=None)
        media=[]
        for a in raw["assets"]:
            verified=json.loads(sql("select row_to_json(v) from media_batch_fixture.verified v where asset="+q(a["asset_id"])))
            media.append(dict(id=a["asset_id"],kind="image",storage_key="/".join((raw["account"],raw["room"],a["asset_id"])),
                mime_type=a["mime"],size_bytes=a["size"],content_hash=a["sha256"],
                width_px=verified["width"],height_px=verified["height"],sort_index=a["position"],
                message_id=mid,conversation_id=raw["room"],owner_account_id=raw["account"],deleted_at=None))
        return dict(message=m,media=media)
    def receipt(self,ticket):
        super().receipt(ticket)
        b=ticket.batch
        raw=sql("select e.payload from media_batch_fixture.event e join media_batch_fixture.message m on m.id=e.message_id where m.actor="+q(b.account)+" and m.client_id="+q(b.client_id[3:]))
        if not raw: return None
        event=json.loads(raw)
        versions={a["asset_id"]:a["object_version"] for a in event["assets"]}
        completed=replace(b,images=tuple(replace(a,object_version=versions[a.id]) for a in b.images))
        return completed,self._ack(completed,event)
    def atomic_commit(self,ticket,batch):
        # This SQL fixture independently locks membership + proof rows and commits
        # message, ordered assets and one outbox event. Local files are synthetic.
        for a,w in zip(batch.images,expected_assets(batch)):
            obj=self.load_exact(ticket,w["storage_key"])
            require(obj["version"]==a.object_version and hashlib.sha256(obj["bytes"]).hexdigest()==a.sha256,"changed object")
        items=[dict(asset_id=a.id,sha256=a.sha256,size=a.size,mime=a.mime,object_version=a.object_version) for a in batch.images]
        args=(batch.account,batch.session,batch.room,batch.client_id[3:],batch.body,json.dumps(items))
        raw=json.loads(sql("select media_batch_fixture.commit_mock("+",".join(map(q,args))+")"))
        return self._ack(batch,raw)
    def canonical_read(self,ticket,batch,ack):
        # Independent read of message and asset rows, not the outbox/ACK.
        mid=ack["message"]["id"]
        m=json.loads(sql("select row_to_json(m) from media_batch_fixture.message m where id="+q(mid)))
        assets=json.loads(sql("select coalesce(jsonb_agg(jsonb_build_object('asset_id',asset_id,'position',position,'sha256',sha,'size',bytes,'mime',mime,'object_version',object_version) order by position),'[]') from media_batch_fixture.asset where message_id="+q(mid)))
        raw=dict(message_id=m["id"],room=m["room"],account=m["actor"],client_id=m["client_id"],body=m["body"],assets=assets)
        require(m["session_id"]==batch.session,"session changed")
        if self.read_error: raw["assets"].pop()
        return self._ack(batch,raw)


# E3c: exercise the EXISTING Bridge + PgOwner transaction, not the E3b
# JavaScript media mock. Two independently authenticated synthetic sessions.
# Mirrors the observed production E6 session fence; no SQL migration or grant.
class SharedIntentPgOwner(PgOwner):
    def __init__(self,directory,n,offset):
        super().__init__(directory,n,offset)
        self.credentials={"fixture-A":uid(3),"fixture-B":uid(19)}
        sql("insert into media_batch_fixture.membership values ("+
            ",".join(map(q,(self.batch.account,uid(19),self.batch.room)))+
            ",true) on conflict do nothing")
    def resolve(self,credential,room):
        if credential not in self.credentials: raise PermissionError("token")
        session=self.credentials[credential]
        allowed=sql("select allowed from media_batch_fixture.membership where actor="+q(self.batch.account)+
                    " and session_id="+q(session)+" and room="+q(room))
        return uid(20),dict(account=self.batch.account,auth_user=uid(20),session=session,
            destination_room=room,role="admin",aal="aal2",identity_verified=True,
            session_active=self.active,account_active=True,destination_member=allowed=="t",
            destination_contact_active=True,anonymous=False,expires_ms=9999999,
            authorization_revision=self.revision)
    def recover_committed(self,credential,batch):
        # Fixture-only canonical projection, NOT a production RPC. Never use
        # the original session's bearer and never call a writer on recovery.
        from general_auth_contract import validate_authorization
        from general_batch_owner_contract import validate_ack
        user,evidence=self.resolve(credential,batch.room)
        validate_authorization(batch,evidence["session"],user,evidence,self.now)
        # Current membership and immutable message + ordered assets in one
        # read statement. No lookup by body alone; no outbox/receipt fallback.
        raw=sql("select jsonb_build_object('message_id',m.id,'room',m.room,'account',m.actor,"+
            "'client_id',m.client_id,'body',m.body,'assets',"+
            "(select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.asset_id,'position',a.position,"+
            "'sha256',a.sha,'size',a.bytes,'mime',a.mime,'object_version',a.object_version) order by a.position),'[]') "+
            "from media_batch_fixture.asset a where a.message_id=m.id)) "+
            "from media_batch_fixture.message m join media_batch_fixture.membership p "+
            "on p.actor=m.actor and p.room=m.room where p.allowed and p.session_id="+q(evidence["session"])+
            " and m.actor="+q(batch.account)+" and m.room="+q(batch.room)+
            " and m.client_id="+q(batch.client_id[3:])+" and m.body="+q(batch.body))
        if not raw: return None
        ack=self._ack(batch,json.loads(raw))
        return validate_ack(batch,ack)

def shared_intent_session_fence(directory):
    o=SharedIntentPgOwner(directory,2,2200);b=o.batch;x=Bridge(o,lambda:o.now)
    other=replace(b,session=uid(19));before=counts()
    t=x.prepare(b,"fixture-A");o.attest(t)
    require(o.recover_committed("fixture-B",other) is None,"uncommitted ACK")
    # The same actor and key are insufficient to resume a session-bound ticket.
    try: x.prepare(other,"fixture-B")
    except (PermissionError,ValueError): pass
    else: raise AssertionError("cross-session prepare accepted")
    try: x.finish(t,"fixture-B")
    except PermissionError: pass
    else: raise AssertionError("cross-session finish accepted")
    require(counts()==before,"denied session wrote rows")
    o.read_error=True
    try: x.finish(t,"fixture-A")
    except ValueError: pass
    else: raise AssertionError("lost canonical ACK not exercised")
    require(counts()==(before[0]+1,before[1]+2,before[2]+1),"one canonical commit")
    o.read_error=False
    a=x.finish(t,"fixture-A")
    try: x.finish(t,"fixture-B")
    except PermissionError: pass
    else: raise AssertionError("cross-session receipt accepted")
    z=o.recover_committed("fixture-B",other)
    require(a==z,"independent canonical read mismatch")
    require(o.recover_committed("fixture-B",replace(other,body="changed")) is None,"wrong caption recovered")
    try: o.recover_committed("fixture-B",replace(other,images=tuple(reversed(other.images))))
    except ValueError: pass
    else: raise AssertionError("wrong order recovered")
    sql("update media_batch_fixture.membership set allowed=false where actor="+q(b.account)+
        " and session_id="+q(other.session)+" and room="+q(b.room))
    try: o.recover_committed("fixture-B",other)
    except PermissionError: pass
    else: raise AssertionError("revoked session recovered")
    require(counts()==(before[0]+1,before[1]+2,before[2]+1),"recovery wrote duplicate")
    print("ACTION-ONCE E3c PG BRIDGE PASS: two independent credentials; existing owner rejects cross-session prepare/finish/receipt; A exact retry and B authorized canonical read; one message, two assets, one event; revoked B denied")

def run():
    require(os.environ.get("MEDIA_FIXTURE_CI")=="1","fixture only")
    require(sql("select current_database()")=="forward_fixture_ci","fixture database required")
    with tempfile.TemporaryDirectory() as tmp:
        for n in range(1,9):
            o=PgOwner(tmp,n,1000+n*20); b=o.batch; x=Bridge(o,lambda:o.now)
            before=counts(); t=x.prepare(b,"fixture-token")
            require(counts()==before,"prepare published")
            o.attest(t)
            # Two independent DB transactions for identical client key, same ACK.
            with ThreadPoolExecutor(2) as pool:
                a,z=[f.result() for f in [pool.submit(x.finish,t,"fixture-token"),pool.submit(x.finish,t,"fixture-token")]]
            require(a==z and a["asset_ids"]==tuple(i.id for i in b.images),"ACK/order")
            require(counts()==(before[0]+1,before[1]+n,before[2]+1),"atomic row counts")
            require(x.finish(t,"fixture-token")==a,"replay")
            require(counts()==(before[0]+1,before[1]+n,before[2]+1),"duplicate event")
            print(f"PG BRIDGE PASS batch={n} assets={n} event=1 exact_replay=1")
        o=PgOwner(tmp,2,2000); x=Bridge(o,lambda:o.now); t=x.prepare(o.batch,"fixture-token"); o.attest(t)
        before=counts(); p=o.objects[expected_assets(o.batch)[1]["storage_key"]]["file"]; p.write_bytes(p.read_bytes()+b"bad")
        try: x.finish(t,"fixture-token")
        except ValueError: pass
        else: raise AssertionError("corrupt file accepted")
        require(counts()==before,"partial commit")
        o=PgOwner(tmp,2,2100); x=Bridge(o,lambda:o.now); t=x.prepare(o.batch,"fixture-token");o.attest(t);before=counts();o.read_error=True
        try: x.finish(t,"fixture-token")
        except ValueError: pass
        else: raise AssertionError("incomplete canonical read accepted")
        require(counts()==(before[0]+1,before[1]+2,before[2]+1),"lost ACK commit")
        o.read_error=False; x.finish(t,"fixture-token")
        require(counts()==(before[0]+1,before[1]+2,before[2]+1),"second commit")
        sql("update media_batch_fixture.membership set allowed=false where actor="+q(o.batch.account)+" and room="+q(o.batch.room))
        try: x.finish(t,"fixture-token")
        except PermissionError: pass
        else: raise AssertionError("revoked replay")
        print("PG BRIDGE PASS corrupt-second rollback, partial read/replay, revoked membership; outbox only, not live Realtime/cache")
        # Previous negative test revokes room membership for A; restore only the disposable fixture.
        sql("update media_batch_fixture.membership set allowed=true where actor="+q(uid(1))+" and session_id="+q(uid(3))+" and room="+q(uid(2)))
        shared_intent_session_fence(tmp)

if __name__=="__main__": run()
