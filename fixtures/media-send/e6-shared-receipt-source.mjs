// Isolated staging only. Extend the accepted same-owner candidate with a
// read-only receipt operation; never impersonate the holder or call the writer.
import assert from "node:assert/strict";
const once=(s,a,b)=>{assert.equal(s.split(a).length,2,"exact receipt anchor");return s.replace(a,()=>b)};
export function addReceiptSQL(s){
 return once(s,"  ELSIF p_action='prepare' THEN\n   IF p_proof IS NOT NULL",`  ELSIF p_action='shared_receipt' THEN
   IF NOT shared OR NOT has_ad OR ad.issuer IS DISTINCT FROM s.auth_session_id
      OR ad.holder=ad.issuer OR p_body IS NOT NULL OR p_manifest IS NOT NULL OR p_proof IS NOT NULL OR p_path IS NOT NULL
   THEN RAISE EXCEPTION 'shared_receipt_denied' USING ERRCODE='42501'; END IF;
   -- Same original caller session and revision were already locked and checked.
   -- Read only; the issuer never receives proof or gains holder authority.
   IF NOT ad.claimed THEN
    IF ad.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'shared_receipt_expired' USING ERRCODE='42501'; END IF;
    result:=jsonb_build_object('state','pending');
   ELSE
    SELECT * INTO STRICT t FROM v21_private.media_0v_ticket_e5
    WHERE actor=s.account_id AND client_id=p_client_id FOR SHARE;
    IF (t.room,t.contact_id,t.actor_version,t.contact_version,t.auth_session_id,t.auth_user_id,t.body,t.manifest)
       IS DISTINCT FROM (ad.room,ad.contact,ad.actor_version,ad.contact_version,ad.holder,ad.auth_user,ad.body,ad.manifest)
    THEN RAISE EXCEPTION 'shared_receipt_conflict' USING ERRCODE='42501'; END IF;
    IF t.receipt IS NULL THEN
     IF t.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'shared_receipt_expired' USING ERRCODE='42501'; END IF;
     result:=jsonb_build_object('state','pending');
    ELSE
     -- Match the persisted canonical receipt to current nondeleted rows.
     -- No core/finish/attest/Storage-byte invocation; no update of receipt.
     PERFORM 1 FROM public.v21_messages m WHERE m.id=(t.receipt->'message'->>'id')::uuid
      AND m.sender_account_id=ad.actor AND m.conversation_id=ad.room AND m.client_id=ad.client_id
      AND m.body=ad.body AND m.deleted_at IS NULL AND to_jsonb(m) @> (t.receipt->'message') FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'shared_receipt_message_conflict' USING ERRCODE='42501'; END IF;
     IF jsonb_typeof(t.receipt->'media') IS DISTINCT FROM 'array'
      OR jsonb_array_length(t.receipt->'media')<>jsonb_array_length(ad.manifest)
     THEN RAISE EXCEPTION 'shared_receipt_count_conflict' USING ERRCODE='42501'; END IF;
     PERFORM 1 FROM public.v21_media_assets ma WHERE ma.message_id=(t.receipt->'message'->>'id')::uuid FOR SHARE;
     IF (SELECT count(*) FROM public.v21_media_assets ma WHERE ma.message_id=(t.receipt->'message'->>'id')::uuid)<>jsonb_array_length(ad.manifest)
     THEN RAISE EXCEPTION 'shared_receipt_count_conflict' USING ERRCODE='42501'; END IF;
     FOR a,ord IN SELECT value,ordinality FROM jsonb_array_elements(ad.manifest) WITH ORDINALITY LOOP
      IF NOT ((t.receipt->'media'->((ord-1)::int)) @> a) THEN RAISE EXCEPTION 'shared_receipt_manifest_conflict' USING ERRCODE='42501'; END IF;
      PERFORM 1 FROM public.v21_media_assets ma WHERE ma.id=(a->>'id')::uuid AND ma.message_id=(t.receipt->'message'->>'id')::uuid
       AND ma.conversation_id=ad.room AND ma.owner_account_id=ad.actor AND ma.deleted_at IS NULL
       AND to_jsonb(ma) @> (t.receipt->'media'->((ord-1)::int)) FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'shared_receipt_asset_conflict' USING ERRCODE='42501'; END IF;
     END LOOP;
     result:=jsonb_build_object('state','committed','ack',t.receipt);
    END IF;
   END IF;
  ELSIF p_action='prepare' THEN
   IF p_proof IS NOT NULL`);
}
export function addReceiptHandler(s){
 s=once(s,'["prepare","finish","issue","handoff"].includes(route)','["prepare","finish","issue","handoff","receipt"].includes(route)');
 return once(s,'   if(route==="handoff"){',`   if(route==="receipt"){
    const r=await call("shared_receipt",claims,room,client);
    if(r?.state==="pending")return reply(200,{ok:true,state:"pending"});
    if(r?.state!=="committed"||!r.ack?.message?.id||!Array.isArray(r.ack.media))bad(503);
    return reply(200,{ok:true,state:"committed",ack:r.ack});
   }
   if(route==="handoff"){`);
}
export function addReceiptComposer(s){
 // Exact ACK validation is shared with the existing successful holder send.
 // Issuer explicitly checks the transfer after reload/reselect; pending is not sent.
 const from=s.indexOf("   const result=await mediaRequest(owner,contact,batch,'finish'");
 const to=s.indexOf("   await acknowledge();if(!current())return;",from);
 assert(from>0&&to>from);
 const ack=s.slice(from,to),check=ack.slice(ack.indexOf("   if(!current()"));
 assert(check.includes("throw Error('media_ack')"));
 s=once(s, "    // No ticket, upload, finish, or fake sent bubble on the offering device.", `    if(command.shared.stage==='transferred'){
     const receipt=await mediaRequest(owner,contact,batch,'receipt',{room,client_id:batch.client_id});
     if(receipt.state==='committed'){
      batch.paths=batch.images.map(x=>owner.accountId+'/'+room+'/'+x.id);
      const ack=receipt.ack,m=ack?.message;
`+check+`
      if(!valid())throw Error('action_scope');
      await acknowledge();if(!current())return;
      confirmed=true;mediaPending.delete(id);
      for(const item of batch.items)DraftMedia.remove(id,item.key);
      if(selected===id&&draftOwner?.session===owner&&draftOwner.contact===id&&Input.commitMessage(draft.value).text===batch.body){draft.value='';drafts.delete(id)}
      if(selected===id)setSendStatus('');
      await loadDirectory();
      if(current()&&selected===id&&root.dataset.screen==='chat'){
       const fresh=rows.find(r=>r.id===id),n=choice,s=await fetchLiveSnapshot(fresh,owner,n);
       if(s&&scope===owner&&choice===n)renderLiveSnapshot(s,fresh,owner,n,{preserve:true});
      }
      return;
     }
     if(receipt.state!=='pending')throw Error('shared_receipt_state');
    }
    // No ticket, upload, finish, or fake sent bubble on the offering device.`);
 return s;
}
