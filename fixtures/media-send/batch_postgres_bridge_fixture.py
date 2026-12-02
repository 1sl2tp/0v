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


# E3d: durable admission BEFORE the session-bound ticket exists. This is
# disposable metadata only, NOT a new message writer or production SQL/API.
# Real owner must enforce admission on every entry; existing E6 does not yet.
class IntentAdmission:
    def __init__(self,owner):
        self.owner=owner
    @staticmethod
    def digest(b):
        from dataclasses import asdict
        # Bind command ID, account, room, body and ordered manifest; not a
        # content-derived command ID. Session deliberately excluded for handoff.
        payload=dict(account=b.account,room=b.room,client_id=b.client_id,body=b.body,
                     images=[asdict(x) for x in b.images])
        return hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()
    def scope(self,credential,b):
        from general_auth_contract import validate_authorization
        from general_batch_owner_contract import validate_batch
        validate_batch(b)
        user,e=self.owner.resolve(credential,b.room)
        validate_authorization(b,b.session,user,e,self.owner.now)
        return e["session"]
    def predicate(self,b):
        return "actor="+q(b.account)+" and room="+q(b.room)+" and client_id="+q(b.client_id)+" and binding="+q(self.digest(b))
    def member(self,b,session):
        return "exists(select 1 from media_batch_fixture.membership p where p.actor="+q(b.account)+" and p.room="+q(b.room)+" and p.session_id="+q(session)+" and p.allowed)"
    def issue(self,credential,b):
        s=self.scope(credential,b)
        manifest=[dict(asset_id=a.id,sha256=a.sha256,size=a.size,mime=a.mime) for a in b.images]
        raw=sql("insert into media_batch_fixture.intent_admission(actor,room,client_id,binding,issuer,holder,claimed,body,manifest) select "+
            ",".join(map(q,(b.account,b.room,b.client_id,self.digest(b),s,s)))+",false,"+q(b.body)+","+q(json.dumps(manifest))+"::jsonb where "+self.member(b,s)+" on conflict do nothing returning client_id")
        if raw!=b.client_id: raise PermissionError("issue conflict")
    def handoff(self,source,recipient,b,new):
        a=self.scope(source,b);z=self.scope(recipient,new)
        if self.digest(b)!=self.digest(new) or a==z: raise ValueError("handoff binding")
        raw=sql("update media_batch_fixture.intent_admission set holder="+q(z)+" where "+self.predicate(b)+
            " and issuer="+q(a)+" and holder="+q(a)+" and not claimed and "+self.member(b,a)+" and "+self.member(b,z)+" returning client_id")
        return raw==b.client_id
    def claim(self,credential,b):
        s=self.scope(credential,b)
        raw=sql("update media_batch_fixture.intent_admission set claimed=true where "+self.predicate(b)+
            " and holder="+q(s)+" and "+self.member(b,s)+" returning client_id")
        return raw==b.client_id
    def prepare(self,bridge,credential,b):
        # Same holder may re-enter after a crash. Do not transfer or create
        # another command once claimed, even if owner ACK has not arrived.
        if not self.claim(credential,b): raise PermissionError("intent not held")
        return bridge.prepare(b,credential)
    def recover(self,credential,b):
        s=self.scope(credential,b)
        found=sql("select client_id from media_batch_fixture.intent_admission where "+self.predicate(b)+
                  " and claimed and (issuer="+q(s)+" or holder="+q(s)+") and "+self.member(b,s))
        if found!=b.client_id: raise PermissionError("intent read denied")
        return self.owner.recover_committed(credential,b)


class AdmissionPgOwner(SharedIntentPgOwner):
    # Exercise the direct Bridge entry, not only IntentAdmission.prepare.
    # In this isolated candidate a shared key is known before any ticket exists.
    def require_claim(self,b):
        g=IntentAdmission(self)
        raw=sql("select client_id from media_batch_fixture.intent_admission where "+g.predicate(b)+
                " and claimed and holder="+q(b.session)+" and "+g.member(b,b.session))
        if raw!=b.client_id: raise PermissionError("shared intent not claimed by session")
    def reserve(self,ticket,paths):
        self.require_claim(ticket.batch)
        return super().reserve(ticket,paths)
    def receipt(self,ticket):
        self.require_claim(ticket.batch)
        return super().receipt(ticket)
    def atomic_commit(self,ticket,batch):
        self.require_claim(ticket.batch)
        return super().atomic_commit(ticket,batch)

def require_direct_commit_denied(batch):
    # Invoke the one existing mock owner transaction directly, bypassing the
    # Python admission helper. Expect its new exact guard, not a missing proof.
    items=[dict(asset_id=a.id,sha256=a.sha256,size=a.size,mime=a.mime,object_version="pending") for a in batch.images]
    args=(batch.account,batch.session,batch.room,batch.client_id[3:],batch.body,json.dumps(items))
    stmt="select media_batch_fixture.commit_mock("+",".join(map(q,args))+")"
    r=subprocess.run(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",stmt],env=ENV,text=True,capture_output=True)
    require(r.returncode!=0 and "shared_intent_denied" in r.stderr,"direct commit admission bypass")

def pre_ticket_handoff(directory):
    # Guarded by run()'s fixed CI-only database check. No production connection.
    # Table and guard are initialized by batch_transaction_fixture.sql in the same isolated DB.
    for offset,race in [(2300,False),(2400,True)]:
        o=AdmissionPgOwner(directory,2,offset);a=o.batch;b=replace(a,session=uid(19))
        sql("update media_batch_fixture.membership set allowed=true where actor="+q(a.account)+" and session_id="+q(b.session)+" and room="+q(a.room))
        x=Bridge(o,lambda:o.now);g=IntentAdmission(o);before=counts();g.issue("fixture-A",a)
        require(not g.claim("fixture-B",b),"ungranted B claimed")
        for credential,batch in [("fixture-A",a),("fixture-B",b)]:
            try: x.prepare(batch,credential)
            except PermissionError: pass
            else: raise AssertionError("direct prepare before claim")
            require_direct_commit_denied(batch)
        require(not g.claim("fixture-A",replace(a,body="wrong")),"wrong body claimed")
        require(not g.claim("fixture-A",replace(a,images=tuple(reversed(a.images)))),"wrong order claimed")
        if race:
            # Both PostgreSQL updates contend for the same durable row. Exactly
            # one wins: claim A OR handoff B, never both.
            with ThreadPoolExecutor(2) as pool:
                f=pool.submit(g.claim,"fixture-A",a)
                h=pool.submit(g.handoff,"fixture-A","fixture-B",a,b)
                claimed,transferred=f.result(),h.result()
            require(claimed!=transferred,"claim/handoff race")
        else:
            transferred=g.handoff("fixture-A","fixture-B",a,b)
            require(transferred,"explicit pre-ticket transfer")
        holder,other,token,other_token=(b,a,"fixture-B","fixture-A") if transferred else (a,b,"fixture-A","fixture-B")
        # Recreate admission object to prove durable metadata, not shared RAM.
        g=IntentAdmission(o)
        require(counts()==before and not o.tickets,"admission published data")
        require(not g.claim(other_token,other),"nonholder claimed")
        try: x.prepare(other,other_token)
        except PermissionError: pass
        else: raise AssertionError("direct prepare nonholder")
        require_direct_commit_denied(other)
        t=g.prepare(x,token,holder);o.attest(t)
        require(not g.handoff("fixture-A","fixture-B",a,b),"transfer after claim")
        try: g.prepare(x,other_token,other)
        except PermissionError: pass
        else: raise AssertionError("nonholder prepare")
        o.read_error=True
        try: x.finish(t,token)
        except ValueError: pass
        else: raise AssertionError("lost ACK not exercised")
        require(counts()==(before[0]+1,before[1]+2,before[2]+1),"canonical commit count")
        o.read_error=False
        require(g.prepare(x,token,holder)==t,"same ticket after restart")
        ack=x.finish(t,token)
        # In the A-claim branch B never received a handoff. Do not grant B read
        # through the intent port simply because it knows the command ID.
        if transferred:
            require(g.recover(other_token,other)==ack,"issuer canonical recovery")
        else:
            try: g.recover(other_token,other)
            except PermissionError: pass
            else: raise AssertionError("ungranted recovery")
        require(g.recover(token,holder)==ack,"holder recovery")
        require_direct_commit_denied(other)
        require_direct_commit_denied(replace(holder,body="wrong"))
        require_direct_commit_denied(replace(holder,images=tuple(reversed(holder.images))))
        sql("update media_batch_fixture.membership set allowed=false where actor="+q(a.account)+" and session_id="+q(holder.session)+" and room="+q(a.room))
        try: g.recover(token,holder)
        except PermissionError: pass
        else: raise AssertionError("revoked holder recovered")
        require(counts()==(before[0]+1,before[1]+2,before[2]+1),"duplicate writer")
        # Restore only disposable membership for subsequent test.
        sql("update media_batch_fixture.membership set allowed=true where actor="+q(a.account)+" and session_id="+q(holder.session)+" and room="+q(a.room))
        print("ACTION-ONCE E3d PG ADMISSION PASS race="+str(race)+" transferred="+str(transferred)+" one message, two assets, one event, direct owner admission guard, session fence intact")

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
        pre_ticket_handoff(tmp)

if __name__=="__main__": run()
