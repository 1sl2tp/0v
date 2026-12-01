"""In-process staging double. PostgreSQL atomicity is separately gated by CI."""
import copy, hashlib, unittest
from dataclasses import replace
from io import BytesIO
from PIL import Image as PILImage
from general_batch_owner_contract import Batch,Image,expected_assets
from general_batch_bridge import Bridge
from test_general_batch_owner_contract import uid,response

class Owner:
    def __init__(self):
        self.now=1000;self.active=True;self.revision="r1";self.tickets={};self.objects={};self.receipts={};self.events={};self.commits=0;self.read_error=False;self.change_after_load=False
    def resolve(self,credential,room):
        if credential!="fixture-token": raise PermissionError("token")
        return uid(20),dict(account=uid(1),auth_user=uid(20),session=uid(3),destination_room=room,role="admin",aal="aal2",identity_verified=True,session_active=self.active,account_active=True,destination_member=room==uid(2),destination_contact_active=True,anonymous=False,expires_ms=9999999,authorization_revision=self.revision)
    def reserve(self,ticket,paths):
        key=(ticket.batch.account,ticket.batch.client_id)
        old=self.tickets.setdefault(key,ticket)
        if old.batch!=ticket.batch or old.auth_user!=ticket.auth_user: raise ValueError("manifest conflict")
        return old
    def receipt(self,ticket):
        if self.tickets.get((ticket.batch.account,ticket.batch.client_id))!=ticket: raise PermissionError("unknown ticket")
        return self.receipts.get(ticket.batch.client_id)
    def load_exact(self,ticket,path):
        obj=self.objects[path]
        if self.change_after_load: self.revision="r2"
        return obj
    def atomic_commit(self,ticket,batch):
        if not self.active or self.revision!=ticket.authorization_revision or self.now>=ticket.expires_ms: raise PermissionError("transaction gate")
        for a,w in zip(batch.images,expected_assets(batch)):
            obj=self.objects[w["storage_key"]]
            if obj["version"]!=a.object_version or hashlib.sha256(obj["bytes"]).hexdigest()!=a.sha256: raise ValueError("object changed")
        ack=response(batch);self.commits+=1
        self.receipts[batch.client_id]=(batch,ack)
        self.events[ack["message"]["id"]]=copy.deepcopy(ack)
        return ack
    def canonical_read(self,ticket,batch,ack):
        read=copy.deepcopy(self.events[ack["message"]["id"]])
        if self.read_error: read["media"].pop()
        return read

def setup(n=8):
    owner=Owner();images=[]
    for i in range(n):
        out=BytesIO();mime="image/png" if i%2==0 else "image/jpeg"
        PILImage.new("RGB",(16,24),(i,40,90)).save(out,format="PNG" if i%2==0 else "JPEG")
        data=out.getvalue()
        a=Image(uid(30+i),hashlib.sha256(data).hexdigest(),len(data),mime,16,24,"pending");images.append(a)
        path="/".join((uid(1),uid(2),a.id))
        owner.objects[path]=dict(owner=uid(20),path=path,version="fixture-object-"+str(i),bytes=data)
    b=Batch(uid(1),uid(2),uid(3),"0v:"+uid(4),"Ảnh mẫu",tuple(images))
    bridge=Bridge(owner,lambda:owner.now)
    return owner,b,bridge

class BridgeTest(unittest.TestCase):
    def test_actual_jpeg_png_all_sizes_exact_replay(self):
        for n in range(1,9):
            o,b,x=setup(n);t=x.prepare(b,"fixture-token")
            self.assertEqual(t,x.prepare(b,"fixture-token"));self.assertEqual(o.commits,0)
            ack=x.finish(t,"fixture-token");self.assertEqual(ack["asset_ids"],tuple(a.id for a in b.images))
            self.assertEqual(ack,x.finish(t,"fixture-token"));self.assertEqual(o.commits,1);self.assertEqual(len(o.events),1)
    def test_bad_second_file_never_commits(self):
        o,b,x=setup(2);t=x.prepare(b,"fixture-token")
        o.objects[expected_assets(b)[1]["storage_key"]]["bytes"]+=b"bad"
        with self.assertRaises(ValueError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,0);self.assertFalse(o.events)
    def test_foreign_object_and_wrong_session(self):
        o,b,x=setup(1)
        with self.assertRaises(PermissionError): x.prepare(replace(b,session=uid(99)),"fixture-token")
        t=x.prepare(b,"fixture-token");o.objects[expected_assets(b)[0]["storage_key"]]["owner"]=uid(99)
        with self.assertRaises(PermissionError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,0)
    def test_revoked_and_changed_revision(self):
        o,b,x=setup(2);t=x.prepare(b,"fixture-token");o.change_after_load=True
        with self.assertRaises(PermissionError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,0)
        o,b,x=setup(1);t=x.prepare(b,"fixture-token");x.finish(t,"fixture-token");o.active=False
        with self.assertRaises(PermissionError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,1)
    def test_expiry_and_changed_body(self):
        o,b,x=setup(1);t=x.prepare(b,"fixture-token")
        with self.assertRaises(ValueError): x.prepare(replace(b,body="changed"),"fixture-token")
        o.now=t.expires_ms
        with self.assertRaises(PermissionError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,0)
    def test_ack_requires_canonical_read_and_no_second_commit(self):
        o,b,x=setup(2);t=x.prepare(b,"fixture-token");o.read_error=True
        with self.assertRaises(ValueError): x.finish(t,"fixture-token")
        self.assertEqual(o.commits,1);o.read_error=False
        self.assertEqual(x.finish(t,"fixture-token")["asset_ids"],tuple(a.id for a in b.images))
        self.assertEqual(o.commits,1);self.assertEqual(len(o.events),1)
