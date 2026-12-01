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

if __name__=="__main__": run()
