"""Offline contract adapter for the observed v21 media response, NOT a live caller.
Only trusted server-side proof and a current authorized session may feed this.
An ACK check cannot undo an unsafe write; official commit must enforce the same
manifest and verified object identity before any insert. No network or secrets.
"""
from dataclasses import dataclass
import re
from general_media_contract import canonical_uuid, digest

@dataclass(frozen=True)
class Image:
    id: str
    sha256: str
    size: int
    mime: str
    width: int
    height: int
    object_version: str

@dataclass(frozen=True)
class Batch:
    account: str
    room: str
    session: str
    client_id: str
    body: str
    images: tuple

def validate_batch(b):
    if not isinstance(b,Batch): raise ValueError("batch")
    for v in (b.account,b.room,b.session): canonical_uuid(v)
    if not isinstance(b.client_id,str) or not b.client_id.startswith("0v:"): raise ValueError("client_id")
    canonical_uuid(b.client_id[3:])
    if not isinstance(b.body,str) or len(b.body)>8000 or b.body!=b.body.strip(" "): raise ValueError("body")
    if not isinstance(b.images,tuple) or not 1<=len(b.images)<=8: raise ValueError("count")
    ids=set()
    for a in b.images:
        if not isinstance(a,Image): raise ValueError("image")
        canonical_uuid(a.id); digest(a.sha256)
        if a.id in ids: raise ValueError("duplicate asset")
        ids.add(a.id)
        if type(a.size) is not int or not 1<=a.size<=15728640 or a.mime not in ("image/jpeg","image/png"): raise ValueError("media")
        if any(type(v) is not int or not 1<=v<=4096 for v in (a.width,a.height)) or a.width*a.height>4000000: raise ValueError("dimensions")
        if not isinstance(a.object_version,str) or not a.object_version: raise ValueError("object version")
    return b

def expected_assets(b):
    validate_batch(b)
    return tuple(dict(id=a.id,kind="image",storage_key="/".join((b.account,b.room,a.id)),
                      mime_type=a.mime,size_bytes=a.size,content_hash=a.sha256,
                      width_px=a.width,height_px=a.height,sort_index=i)
                 for i,a in enumerate(b.images))

def validate_ack(b, ack):
    """Strictly normalize the observed {message,media} shape.
    Does not attest byte identity, session freshness or live delivery.
    The official owner must verify those BEFORE returning this response.
    """
    assets=expected_assets(b)
    if not isinstance(ack,dict) or not isinstance(ack.get("message"),dict) or not isinstance(ack.get("media"),list): raise ValueError("ack shape")
    m=ack["message"]
    if any(m.get(k)!=v for k,v in dict(conversation_id=b.room,sender_account_id=b.account,client_id=b.client_id,body=b.body).items()) or "deleted_at" not in m or m["deleted_at"] is not None: raise ValueError("message mismatch")
    mid=canonical_uuid(m.get("id"))
    if len(ack["media"])!=len(assets): raise ValueError("asset count")
    for got,want in zip(ack["media"],assets):
        expected=dict(want,message_id=mid,conversation_id=b.room,owner_account_id=b.account)
        if not isinstance(got,dict) or any(got.get(k)!=v for k,v in expected.items()) or "deleted_at" not in got or got["deleted_at"] is not None: raise ValueError("asset mismatch")
        if any(type(got.get(k)) is not int for k in ("size_bytes","width_px","height_px","sort_index")): raise ValueError("asset type")
    return dict(message_id=mid,client_id=b.client_id,asset_ids=tuple(a["id"] for a in assets))

def reconcile(b,ack,canonical_read):
    """Do not mark sent from a transport response alone. Both views must match.
    canonical_read is a synthetic stand-in for an authorized complete room read,
    never an untrusted Realtime delta or a browser-created optimistic message.
    """
    sent=validate_ack(b,ack)
    if validate_ack(b,canonical_read)!=sent: raise ValueError("canonical read mismatch")
    return sent
