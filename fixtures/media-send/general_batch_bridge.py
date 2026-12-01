"""Private media bridge candidate, exercised only in isolated CI.
Dependencies are trusted server owner adapters, never browser-supplied claims.
No HTTP endpoint, credentials, public grants or direct v21 RPC calls.
"""
from dataclasses import dataclass, replace
from general_batch_owner_contract import Batch, Image, validate_batch, expected_assets, reconcile
from general_auth_contract import validate_authorization, validate_authorization_pair
from general_image_verify import verify_general_image
from general_media_contract import canonical_uuid

@dataclass(frozen=True)
class Ticket:
    batch: Batch
    auth_user: str
    authorization_revision: str
    expires_ms: int

class Bridge:
    def __init__(self, owner, clock):
        self.owner=owner
        self.clock=clock

    def _authorized(self,batch,credential):
        # resolve() must be implemented by the existing server authentication owner;
        # it validates the actual access token and current account/contact membership.
        user,evidence=self.owner.resolve(credential,batch.room)
        canonical_uuid(user)
        now=self.clock()
        validate_authorization(batch,batch.session,user,evidence,now)
        revision=evidence.get("authorization_revision")
        if not isinstance(revision,str) or not revision: raise PermissionError("revision missing")
        return user,evidence,now

    def prepare(self,batch,credential):
        validate_batch(batch)
        if any(a.object_version!="pending" for a in batch.images): raise ValueError("version must be server assigned")
        user,evidence,now=self._authorized(batch,credential)
        ticket=Ticket(batch,user,evidence["authorization_revision"],now+900000)
        # Owner atomically reserves exact paths and asset ids, returns original ticket
        # for same key. No message insert or client-authorized overwrite here.
        saved=self.owner.reserve(ticket,expected_assets(batch))
        if not isinstance(saved,Ticket) or saved.batch!=batch or saved.auth_user!=user or saved.authorization_revision!=ticket.authorization_revision or saved.expires_ms<=now or saved.expires_ms>ticket.expires_ms:
            raise PermissionError("ticket mismatch")
        return saved

    def finish(self,ticket,credential):
        if not isinstance(ticket,Ticket): raise ValueError("ticket")
        b=ticket.batch
        validate_batch(b)
        user,before,start=self._authorized(b,credential)
        if user!=ticket.auth_user or before["authorization_revision"]!=ticket.authorization_revision: raise PermissionError("ticket scope")
        # Receipt lookup must enforce current membership and exact manifest under lock.
        previous=self.owner.receipt(ticket)
        if previous is not None:
            completed,ack=previous
            if replace(completed,images=tuple(replace(a,object_version="pending") for a in completed.images))!=b: raise ValueError("receipt manifest")
            user2,after,end=self._authorized(b,credential)
            if user2!=user: raise PermissionError("identity changed")
            validate_authorization_pair(b,b.session,user,before,after,start,end)
            return reconcile(completed,ack,self.owner.canonical_read(ticket,completed,ack))
        if start>=ticket.expires_ms: raise PermissionError("expired ticket")
        verified=[]
        for a,want in zip(b.images,expected_assets(b)):
            # Private loader returns immutable bytes + object identity, not browser metadata.
            obj=self.owner.load_exact(ticket,want["storage_key"])
            if obj.get("owner")!=user or obj.get("path")!=want["storage_key"] or not isinstance(obj.get("version"),str) or obj["version"] in ("","pending"): raise PermissionError("object identity")
            proof=verify_general_image(obj.get("bytes"),a.size,a.sha256,a.mime)
            if (proof["width"],proof["height"])!=(a.width,a.height): raise ValueError("dimensions")
            verified.append(replace(a,object_version=obj["version"]))
        completed=replace(b,images=tuple(verified))
        user2,after,end=self._authorized(b,credential)
        if user2!=user or end>=ticket.expires_ms: raise PermissionError("ticket expired or identity changed")
        validate_authorization_pair(b,b.session,user,before,after,start,end)
        # Must recheck authorization revision and locked immutable objects inside
        # the SAME transaction as canonical message/assets/receipt/outbox commit.
        # Merely validating the returned ACK cannot make an unsafe writer safe.
        ack=self.owner.atomic_commit(ticket,completed)
        return reconcile(completed,ack,self.owner.canonical_read(ticket,completed,ack))
