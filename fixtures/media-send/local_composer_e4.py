"""E4 staging-only adapter for the existing Bridge; no production owner or public endpoint."""
import json, time, uuid, base64, subprocess, queue, threading
from dataclasses import replace
from general_batch_bridge import Bridge, Ticket
from general_batch_owner_contract import Batch, Image, expected_assets, validate_ack
from general_media_contract import canonical_uuid

ROOM="30000000-0000-4000-8000-000000000001"
def run(host):
    sql,q,req,js,counts=(host[k] for k in ("sql","q","req","js","counts"))
    a,b,a2,b2=(host[k] for k in ("a","b","a2","b2"))
    key,service,root=(host[k] for k in ("KEY","SERVICE","root"))
    clock=lambda:int(time.time()*1000)
    sql("""
    alter table public.ci_media_member add column revision bigint not null default 1;
    alter table ci_media_private.batch add column auth_revision bigint;
    create function ci_media_private.commit_bridge(p_actor uuid,p_session uuid,p_client uuid,p_body text,p_manifest jsonb,p_revision bigint)
    returns jsonb language plpgsql set search_path='' as $e4$
    begin
      perform 1 from public.ci_media_member where actor=p_actor and allowed and revision=p_revision for share;
      if not found then raise exception 'authorization_revision_denied'; end if;
      perform 1 from ci_media_private.batch where client_id=p_client and auth_revision=p_revision for share;
      if not found then raise exception 'ticket_revision_denied'; end if;
      return ci_media_private.commit_batch(p_actor,p_session,p_client,p_body,p_manifest);
    end $e4$;
    revoke all on function ci_media_private.commit_bridge(uuid,uuid,uuid,text,jsonb,bigint) from public,anon,authenticated;
    update public.ci_media_member set allowed=true,revision=revision+1;
    """)
    # Single serialized fixture service, with server-side tickets bound to real
    # verified access token, session, room, revision and immutable manifest.
    class Owner:
        def __init__(self):
            self.tickets={}; self.credentials={}; self.paths=set()
        def resolve(self,credential,room):
            if room!=ROOM or not isinstance(credential,str): raise PermissionError("room")
            identity=js("/auth/v1/user",credential)
            s=credential.split(".")[1]
            claims=json.loads(base64.urlsafe_b64decode(s+"="*(-len(s)%4)))
            actor=canonical_uuid(identity["id"]); session=canonical_uuid(claims["session_id"])
            if actor!=claims["sub"] or actor not in (a,b): raise PermissionError("identity")
            rev=sql("select revision from public.ci_media_member where actor="+q(actor)+" and allowed")
            active=sql("select count(*) from auth.sessions where id="+q(session)+" and user_id="+q(actor)+" and aal::text='aal2' and (not_after is null or not_after>clock_timestamp())")=="1"
            return actor,dict(account=actor,auth_user=actor,session=session,destination_room=room,role="admin",aal=claims["aal"],identity_verified=True,session_active=active,account_active=bool(rev),destination_member=bool(rev),destination_contact_active=bool(rev),anonymous=identity.get("is_anonymous",False),expires_ms=int(claims["exp"])*1000,authorization_revision=rev)
        def manifest(self,batch):
            return [dict(path=x["storage_key"],sha=x["content_hash"],size=x["size_bytes"],mime=x["mime_type"],width=x["width_px"],height=x["height_px"]) for x in expected_assets(batch)]
        def reserve(self,ticket,assets):
            batch=ticket.batch; k=batch.client_id
            old=self.tickets.get(k)
            if old:
                if old.batch!=batch or old.auth_user!=ticket.auth_user or old.authorization_revision!=ticket.authorization_revision: raise PermissionError("manifest conflict")
                return old
            manifest=self.manifest(batch); client=k[3:]
            rows="".join("insert into public.ci_media_ticket(path,actor,sha,size,mime,batch_id,position,expires) values("+",".join(map(q,(x["path"],batch.account,x["sha"],x["size"],x["mime"],client,i)))+",to_timestamp("+str(ticket.expires_ms/1000)+")); " for i,x in enumerate(manifest))
            sql("begin; do $reserve$ begin perform 1 from public.ci_media_member where actor="+q(batch.account)+" and allowed and revision="+q(ticket.authorization_revision)+" for share; if not found then raise exception 'authorization_revision_denied'; end if; perform 1 from auth.sessions where id="+q(batch.session)+" and user_id="+q(batch.account)+" and aal::text='aal2' and (not_after is null or not_after>clock_timestamp()) for share; if not found then raise exception 'session_denied'; end if; end $reserve$; insert into ci_media_private.batch(client_id,actor,session_id,body,manifest,expires,auth_revision) values("+",".join(map(q,(client,batch.account,batch.session,batch.body,json.dumps(manifest))) )+",to_timestamp("+str(ticket.expires_ms/1000)+"),"+q(ticket.authorization_revision)+"); "+rows+"commit;")
            self.paths.update(x["path"] for x in manifest); self.tickets[k]=ticket
            return ticket
        def ack(self,batch,mid):
            return dict(message=dict(id=mid,conversation_id=batch.room,sender_account_id=batch.account,client_id=batch.client_id,body=batch.body,deleted_at=None),media=[dict(x,message_id=mid,conversation_id=batch.room,owner_account_id=batch.account,deleted_at=None) for x in expected_assets(batch)])
        def receipt(self,ticket):
            batch=ticket.batch
            raw=sql("select e.ack from public.ci_media_event e join public.ci_media_message m on m.id=e.message_id where m.client_id="+q(batch.client_id[3:])+" and m.actor="+q(batch.account))
            if not raw:return None
            result=json.loads(raw)
            if result["assets"]!=self.manifest(batch) or result["body"]!=batch.body:raise ValueError("receipt manifest")
            images=[]
            for img,x in zip(batch.images,self.manifest(batch)):
                v=sql("select object_version from public.ci_media_ticket where path="+q(x["path"]))
                images.append(replace(img,object_version=v))
            full=replace(batch,images=tuple(images))
            return full,self.ack(full,result["message_id"])
        def load_exact(self,ticket,path):
            if path not in {x["storage_key"] for x in expected_assets(ticket.batch)}:raise PermissionError("path")
            version=sql("select version from storage.objects where bucket_id='ci-media' and owner_id="+q(ticket.auth_user)+" and name="+q(path))
            if not version:raise PermissionError("missing object")
            data=req("/storage/v1/object/authenticated/ci-media/"+path,service)
            return dict(owner=ticket.auth_user,path=path,version=version,bytes=data)
        def atomic_commit(self,ticket,completed):
            batch=ticket.batch
            # Bridge has checked exact downloaded bytes. Record their versions;
            # commit_bridge locks revision + actual immutable object identity.
            for img,x in zip(completed.images,self.manifest(batch)):
                sql("update public.ci_media_ticket set object_version="+q(img.object_version)+" where path="+q(x["path"])+" and batch_id="+q(batch.client_id[3:]))
            raw=sql("select ci_media_private.commit_bridge("+",".join(map(q,(batch.account,batch.session,batch.client_id[3:],batch.body,json.dumps(self.manifest(batch)),ticket.authorization_revision)))+")")
            result=json.loads(raw)
            return self.ack(completed,result["message_id"])
        def canonical_read(self,ticket,completed,ack):
            credential=self.credentials[ticket.batch.client_id]; mid=ack["message"]["id"]
            m=js("/rest/v1/ci_media_message?id=eq."+mid,credential)
            rows=js("/rest/v1/ci_media_asset?message_id=eq."+mid+"&order=position.asc",credential)
            ev=js("/rest/v1/ci_media_event?message_id=eq."+mid,credential)
            assert len(m)==len(ev)==1 and m[0]["actor"]==completed.account and m[0]["body"]==completed.body and m[0]["client_id"]==completed.client_id[3:]
            manifest=self.manifest(completed)
            assert ev[0]["ack"]["assets"]==manifest and len(rows)==len(manifest)
            assert all(row["path"]==x["path"] and row["sha"]==x["sha"] and row["position"]==i for i,(row,x) in enumerate(zip(rows,manifest)))
            return self.ack(completed,mid)
    owner=Owner(); bridge=Bridge(owner,clock)
    proc=subprocess.Popen(["node",str(root/"tests/media-send-local-composer.cjs")],cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def send(value):
        proc.stdin.write(json.dumps(value)+"\n");proc.stdin.flush()
    send(dict(key=key,tokens=[a2,b2],users=[a,b]))
    commands=queue.Queue()
    def collect():
        for line in proc.stdout:commands.put(line.strip())
        commands.put("EOF")
    threading.Thread(target=collect,daemon=True).start()
    complete=set(); case=None; ack=None; initial=None; attempts=0
    try:
        while True:
            line=commands.get(timeout=180)
            if line=="FINISH":break
            if line=="EOF":raise AssertionError("E4 browser exited")
            m=json.loads(line); action=m["action"]; engine=m["engine"]; data=m.get("proof",{})
            assert engine in ("chromium","webkit")
            if action=="begin":
                n=data["n"];assert 1<=n<=8 and (engine,n) not in complete and case is None
                sql("update public.ci_media_member set allowed=true,revision=revision+1")
                case=(engine,n);initial=counts();ack=None;attempts=0;send(dict(ok=True))
            elif action in ("prepare","finish"):
                try:
                    token=data["credential"]; x=data["payload"]; assert case and engine==case[0]
                    actor,evidence=owner.resolve(token,ROOM)
                    if actor!=a:raise PermissionError("sender")
                    if action=="prepare":
                        assert x["body"]==("Đối chiếu công nợ · mẫu staging\nCông nợ còn lại: 20\n" if case[1]==8 else "")+"E4 "+engine+" "+str(case[1]) and len(x["images"])==case[1]
                        batch=Batch(actor,ROOM,evidence["session"],x["client_id"],x["body"],tuple(Image(i["id"],i["sha256"],i["size"],i["mime"],i["width"],i["height"],"pending") for i in x["images"]))
                        if case[1]==1:
                            # Simulate revision changing after resolve but before reserve.
                            # The transaction must refuse to create even a pending ticket.
                            stale=Ticket(batch,actor,str(int(evidence["authorization_revision"])+1),clock()+900000)
                            before_reserve=sql("select count(*) from ci_media_private.batch")
                            before_tickets=sql("select count(*) from public.ci_media_ticket")
                            try:owner.reserve(stale,expected_assets(batch))
                            except subprocess.CalledProcessError:pass
                            else:raise AssertionError("stale revision reserve accepted")
                            assert sql("select count(*) from ci_media_private.batch")==before_reserve
                            assert sql("select count(*) from public.ci_media_ticket")==before_tickets
                            assert batch.client_id not in owner.tickets
                            print("LOCAL E4 STALE REVISION RESERVE DENIED "+engine,flush=True)
                        t=bridge.prepare(batch,token);owner.credentials[batch.client_id]=token
                        assert counts()==initial
                        send(dict(ok=True,paths=[v["storage_key"] for v in expected_assets(batch)]))
                    else:
                        t=owner.tickets[x["client_id"]]
                        owner.credentials[t.batch.client_id]=token
                        result=bridge.finish(t,token);attempts+=1
                        assert counts()==(initial[0]+1,initial[1]+case[1],initial[2]+1)
                        if ack is not None:assert ack==result
                        ack=result
                        send(dict(ok=True,ack=owner.ack(t.batch,result["message_id"])))
                except (AssertionError,ValueError,PermissionError,KeyError,subprocess.CalledProcessError) as exc:
                    print("E4 BRIDGE REJECT "+type(exc).__name__,flush=True)
                    send(dict(ok=False))
            elif action=="status":
                assert case and ack is not None and attempts==(2 if case[1]==8 else 1)
                send(dict(message_id=ack["message_id"],attempts=attempts))
            elif action=="revoke":
                sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(b))
                assert js("/rest/v1/ci_media_message",b2)==[]
                send(dict(revoked=True))
            elif action=="done":
                assert case and case==(engine,data["n"]) and ack is not None
                t=next(t for t in owner.tickets.values() if t.batch.client_id==ack["client_id"])
                if case[1]==1:
                    # Expire only the synthetic session inside a rolled-back transaction.
                    # A committed receipt must not bypass the canonical writer's session gate.
                    batch=t.batch
                    call="perform ci_media_private.commit_bridge("+",".join(map(q,(batch.account,batch.session,batch.client_id[3:],batch.body,json.dumps(owner.manifest(batch)),t.authorization_revision)))+");"
                    sql("begin; update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id="+q(batch.session)+" and user_id="+q(batch.account)+"; do $expiry$ begin "+call+" raise exception 'expired_session_replay_accepted'; exception when raise_exception then if SQLERRM<>'session_denied' then raise; end if; end $expiry$; rollback;")
                    assert counts()==(initial[0]+1,initial[1]+case[1],initial[2]+1)
                    print("LOCAL E4 EXPIRED SESSION REPLAY DENIED "+engine,flush=True)
                sql("update public.ci_media_member set allowed=false,revision=revision+1 where actor="+q(a))
                try:bridge.finish(t,a2)
                except PermissionError:pass
                else:raise AssertionError("revoked replay accepted")
                assert counts()==(initial[0]+1,initial[1]+case[1],initial[2]+1)
                complete.add(case);case=None
                print("LOCAL E4 EXACT RUNTIME COMPOSER PASS "+engine+" "+json.dumps(data),flush=True)
                send(dict(ok=True))
            else:raise AssertionError("protocol")
        assert complete=={(e,n) for e in ("chromium","webkit") for n in range(1,9)} and proc.wait(timeout=15)==0
    finally:
        if proc.poll() is None:proc.terminate();proc.wait(timeout=10)
        if owner.paths:req("/storage/v1/object/ci-media",service,"DELETE",{"prefixes":sorted(owner.paths)})
        assert sql("select count(*) from storage.objects where bucket_id='ci-media'")=="0"
        print("LOCAL E4 STORAGE CLEANUP PASS",flush=True)
