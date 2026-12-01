import copy
import unittest
from dataclasses import replace
from general_batch_owner_contract import Batch, Image, validate_batch, expected_assets, validate_ack, reconcile

def uid(n): return f"00000000-0000-4000-8000-{n:012d}"
def make(n=8):
    return Batch(uid(1),uid(2),uid(3),"0v:"+uid(4),"Mẫu bánh Tết",
        tuple(Image(uid(10+i),("a" if i%2 else "b")*64,100+i,"image/jpeg" if i%2 else "image/png",16,24,"fixture-v1") for i in range(n)))
def response(b):
    m=dict(id=uid(5),conversation_id=b.room,sender_account_id=b.account,client_id=b.client_id,body=b.body,deleted_at=None)
    return dict(message=m,media=[dict(a,message_id=m["id"],conversation_id=b.room,owner_account_id=b.account,deleted_at=None) for a in expected_assets(b)])

class OwnerBatch(unittest.TestCase):
    def test_all_sizes_order_and_canonical_read(self):
        for n in range(1,9):
            b=make(n); r=response(b)
            self.assertEqual(reconcile(b,r,copy.deepcopy(r))["asset_ids"],tuple(a.id for a in b.images))
    def test_manifest_bounds(self):
        b=make()
        for bad in [make(0),make(9),replace(b,images=(b.images[0],)*2),replace(b,body="x"*8001),replace(b,images=(replace(b.images[0],mime="image/svg+xml"),)),replace(b,images=(replace(b.images[0],object_version=""),))]:
            with self.assertRaises(ValueError): validate_batch(bad)
    def test_replay_binding(self):
        b=make();r=response(b)
        for field,val in [("body","changed"),("client_id","0v:"+uid(99)),("conversation_id",uid(99)),("sender_account_id",uid(99)),("deleted_at","deleted")]:
            changed=copy.deepcopy(r);changed["message"][field]=val
            with self.assertRaises(ValueError): validate_ack(b,changed)
    def test_asset_tampering(self):
        b=make();r=response(b)
        for field,val in [("content_hash","c"*64),("mime_type","image/jpeg"),("storage_key","wrong"),("sort_index",7),("width_px",17),("size_bytes",False),("owner_account_id",uid(99)),("message_id",uid(99)),("deleted_at","deleted")]:
            changed=copy.deepcopy(r);changed["media"][0][field]=val
            with self.assertRaises(ValueError): validate_ack(b,changed)
    def test_partial_or_reordered_ack(self):
        b=make();r=response(b)
        for media in (r["media"][:-1],r["media"][::-1],r["media"]+[r["media"][0]]):
            with self.assertRaises(ValueError): validate_ack(b,dict(r,media=media))
    def test_read_after_ack_mismatch(self):
        b=make();r=response(b);read=copy.deepcopy(r)
        read["message"]["id"]=uid(99)
        for a in read["media"]: a["message_id"]=uid(99)
        with self.assertRaises(ValueError): reconcile(b,r,read)

if __name__=="__main__": unittest.main()
