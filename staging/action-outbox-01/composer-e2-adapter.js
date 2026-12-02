 // E2c isolated actual composer adapter; invoked only by generated fixture.
 let stageSession=null,stageOwner=null,stageOutbox=null;const stageRecords=new Map(),stageUrls=new Map();
 function stageFence(token){try{const p=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));return p.aal==='aal2'&&ThreadBillAutoPolicy.uuid(p.session_id)?p.session_id:null}catch{return null}}
 function stageCurrent(owner){return scope===owner&&owner?.approved===true&&stageOwner===owner&&(!stageOutbox||stageOutbox.isActive())}
 async function stageAuthorize(owner,record){
  if(!stageCurrent(owner))throw Error('outbox_scope');
  const {data,error}=await client.auth.getSession();
  if(error||stageFence(data?.session?.access_token)!==owner.outboxFence||data?.session?.user?.id!==owner.outboxAuthUser)throw Error('outbox_scope');
  const auth=await LiveAuthAPI.inspect(client);if(auth.state!=='ready'||auth.accountId!==owner.accountId||!stageCurrent(owner))throw Error('outbox_scope');
  const result=await rpc('v0_admin_read',{p_kind:'directory'});if(result?.account_id!==owner.accountId||!stageCurrent(owner)||!result.contacts?.some(r=>r.id===record.contact&&(record.room===null&&!record.assets.length||r.conversation_id===record.room)&&!r.deleted_at&&!r.locked_at)||!rows.some(r=>r.id===record.contact&&(record.room===null&&!record.assets.length||r.conversationId===record.room)))throw Error('outbox_scope');
  const again=await client.auth.getSession();if(again.error||stageFence(again.data?.session?.access_token)!==owner.outboxFence||!stageCurrent(owner))throw Error('outbox_scope');
 }
 function stageMessages(row,snapshot){return [...stageRecords.values()].filter(r=>r.contact===row.id&&(r.room===row.conversationId||r.room===null&&!r.assets.length&&(!r.receipt?.room||!row.conversationId||r.receipt.room===row.conversationId))&&!snapshot.msgs.some(m=>m.mine&&(m.clientId===r.key||m.id===r.receipt?.id||(r.assets.length&&r.assets.every(a=>snapshot.assets.some(x=>x.message_id===m.id&&x.id===a.id&&x.storage_key===r.account+'/'+r.room+'/'+a.id&&x.mime_type===a.mime&&x.width_px===a.width&&x.height_px===a.height))))&&m.text===r.body&&(!r.assets.length||r.assets.every(a=>snapshot.assets.some(x=>x.message_id===m.id&&x.id===a.id&&x.storage_key===r.account+'/'+r.room+'/'+a.id&&x.mime_type===a.mime&&x.width_px===a.width&&x.height_px===a.height))))).map(r=>LiveChatSnapshotPolicy.localMessage(r.key,r.body,r.at,r.state==='held'))}
 function stageMedia(id){return stageRecords.get(id)?.assets.map(a=>({id:a.id,kind:'image',width:a.width,height:a.height,src:stageUrls.get(a.id),alt:'Ảnh chờ gửi',lazy:false}))||[]}
 function stageProject(owner,records){
  if(!stageCurrent(owner))return;const keep=new Set();stageRecords.clear();for(const r of records){if(!rows.some(x=>x.id===r.contact&&(x.conversationId===r.room||r.room===null&&!r.assets.length)))continue;stageRecords.set('pending:'+r.key,r);for(const a of r.assets){keep.add(a.id);if(!stageUrls.has(a.id))stageUrls.set(a.id,URL.createObjectURL(a.blob))}}
  const row=rows.find(r=>r.id===selected),snapshot=row&&(getLiveSnapshot(owner,row.conversationId)||(!row.conversationId?{room:null,msgs:[],assets:[],mediaKnown:true}:null));
  if(snapshot&&root.dataset.screen==='chat'&&!navigationPending)renderLiveSnapshot(snapshot,row,owner,choice,{preserve:true});
  for(const [id,url] of stageUrls)if(!keep.has(id)){if(document.querySelector('dialog[open] [data-media-viewer-stage]'))continue;URL.revokeObjectURL(url);stageUrls.delete(id)}
 }
 async function stageStop(revoke){
  const s=stageSession;stageSession=null;stageOwner=null;stageOutbox=null;stageRecords.clear();for(const url of stageUrls.values())URL.revokeObjectURL(url);stageUrls.clear();if(s)await s.stop({revoke});
 }
 async function stageStart(owner){
  const {data,error}=await client.auth.getSession(),fence=stageFence(data?.session?.access_token);if(error||!fence||!ThreadBillAutoPolicy.uuid(data?.session?.user?.id)||scope!==owner)throw Error('outbox_scope');
  owner.outboxFence=fence;owner.outboxAuthUser=data.session.user.id;stageOwner=owner;
  const outbox=await StageOutbox.createOutbox({onAck:(record,ack,valid)=>ActionController.acknowledgeOutbox(record,valid),scope:{account:owner.accountId,fence},isAuthorized:()=>scope===owner&&owner.approved===true&&stageOwner===owner,onInvalidated:()=>{if(scope===owner){void stageStop(false);clear();show('guest')}},classify:e=>/outbox_scope|invalid_send_response|media_ack|media_ticket_paths|outbox_corrupt|permission|forbidden|unauthor/i.test(String(e?.message||e))?'permanent':'transient',send:async record=>{
   await stageAuthorize(owner,record);const row=rows.find(r=>r.id===record.contact&&r.conversationId===record.room);
   if(!record.assets.length){
    const result=await rpc('v0_admin_send_text',{p_contact_id:record.contact,p_client_id:record.key,p_body:record.body});
    if(result?.account_id!==owner.accountId||!ThreadBillAutoPolicy.uuid(result.message_id)||!ThreadBillAutoPolicy.uuid(result.conversation_id)||(record.room!==null&&result.conversation_id!==record.room))throw Error('invalid_send_response');
    return {kind:'text',id:result.message_id,room:result.conversation_id};
   }
   // Same existing mediaRequest owner, exact original prepare/upload/finish and ACK fields.
   const batch={room:record.room,client_id:record.key,body:record.body,images:record.assets.map(({id,sha256,size,mime,width,height})=>({id,sha256,size,mime,width,height}))};
   const ticket=await mediaRequest(owner,row,batch,'prepare',{room:batch.room,client_id:batch.client_id,body:batch.body,images:batch.images});
   const expected=batch.images.map(x=>owner.accountId+'/'+batch.room+'/'+x.id);
   if(JSON.stringify(ticket.paths)!==JSON.stringify(expected))throw Error('media_ticket_paths');
   if(ticket.state!=='committed'&&ticket.state!=='verified')for(let i=0;i<record.assets.length;i++)await mediaRequest(owner,row,batch,'upload',expected[i],record.assets[i].blob);
   const result=await mediaRequest(owner,row,batch,'finish',{room:batch.room,client_id:batch.client_id}),ack=result.ack,m=ack?.message;
   if(!stageCurrent(owner)||!ThreadBillAutoPolicy.uuid(m?.id)||m.conversation_id!==batch.room||m.sender_account_id!==owner.accountId||m.client_id!==batch.client_id||m.body!==batch.body||!Array.isArray(ack.media)||ack.media.length!==batch.images.length||!ack.media.every((a,i)=>{const x=batch.images[i];return a.id===x.id&&a.message_id===m.id&&a.conversation_id===batch.room&&a.owner_account_id===owner.accountId&&a.storage_key===expected[i]&&a.kind==='image'&&a.content_hash===x.sha256&&Number(a.size_bytes)===x.size&&a.mime_type===x.mime&&a.width_px===x.width&&a.height_px===x.height&&a.sort_index===i&&!a.deleted_at}))throw Error('media_ack');
   return {kind:'media',id:m.id,room:batch.room};
  },verifyAck:async(record,ack)=>{
   // Do not delete payload until the existing owner receipt and authorized read agree.
   await stageAuthorize(owner,record);const room=record.room||ack.room;if(!ThreadBillAutoPolicy.uuid(room)||(ack.room&&ack.room!==room))return false;
   if(record.room===null){const directory=await rpc('v0_admin_read',{p_kind:'directory'});if(directory?.account_id!==owner.accountId||!directory.contacts?.some(r=>r.id===record.contact&&r.conversation_id===room&&!r.deleted_at&&!r.locked_at)||!stageCurrent(owner))return false}
   const result=await rpc('v0_admin_read',{p_kind:'thread',p_conversation_id:room});
   if(result?.account_id!==owner.accountId||!result.messages?.some(m=>m.id===ack.id&&(m.client_id==null||m.client_id===record.key)&&m.sender_account_id===owner.accountId&&m.conversation_id===room&&m.body===record.body&&!m.deleted_at))return false;
   if(record.assets.length){const media=await rpc('v0_admin_media',{p_conversation_id:record.room});if(media?.account_id!==owner.accountId||!record.assets.every((a,i)=>media.assets?.some(x=>x.message_id===ack.id&&x.id===a.id&&x.storage_key===owner.accountId+'/'+record.room+'/'+a.id&&x.kind==='image'&&x.mime_type===a.mime&&x.width_px===a.width&&x.height_px===a.height&&x.sort_index===i&&!x.deleted_at)))return false}
   const projected=stageRecords.get('pending:'+record.key);if(projected)projected.receipt={kind:ack.kind,id:ack.id,room};
   if(record.room===null){await loadDirectory();if(!stageCurrent(owner)||!rows.some(r=>r.id===record.contact&&r.conversationId===room))return false}
   const row=rows.find(r=>r.id===record.contact);
   if(selected===record.contact&&root.dataset.screen==='chat'){if(record.room===null)thread.dataset.liveRoom=room;const n=choice,s=await fetchLiveSnapshot(row,owner,n);if(s&&stageCurrent(owner)&&choice===n)renderLiveSnapshot(s,row,owner,n,{preserve:true})}
   return stageCurrent(owner);
  }});
  if(!stageCurrent(owner)){outbox.close();return}
  stageOutbox=outbox;stageSession=StageOutbox.createOutboxSession({controller:ActionController,outbox,authorized:()=>stageCurrent(owner),project:records=>stageProject(owner,records),accepted:(_receipt,intent)=>{
   if(!intent.valid())return;
   for(const item of intent.items)DraftMedia.remove(intent.contact,item.key);
   draft.value='';drafts.delete(intent.contact);updateComposer();setSendStatus('');ScrollController.explicitLocalSend();draft.focus({preventScroll:true});
  },error:()=>{if(stageCurrent(owner)&&selected)setSendStatus('Lệnh chờ gửi cần kiểm tra lại.')}});await stageSession.start();
 }
 async function stageAdmit(owner,row,body,items){
  if(!stageCurrent(owner)||!stageSession){setSendStatus('Chưa khôi phục hàng đợi an toàn. Giữ bản nháp.');return}
  const route=navigationEpoch,keys=JSON.stringify(items.map(x=>x.key));
  const valid=()=>stageCurrent(owner)&&selected===row.id&&active===row.id&&draftOwner?.session===owner&&draftOwner.contact===row.id&&root.dataset.screen==='chat'&&!navigationPending&&route===navigationEpoch&&rows.some(r=>r.id===row.id&&r.conversationId===row.conversationId)&&Input.commitMessage(draft.value).text===body&&!DraftMedia.pending(row.id)&&JSON.stringify(DraftMedia.list(row.id).map(x=>x.key))===keys;
  if(!valid())return;sending=true;updateComposer();
  try{const assets=[];for(const x of items){const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await x.blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');if(!valid())return;assets.push({blob:x.blob,sha256,width:x.width,height:x.height})}const result=await stageSession.admit({account:owner.accountId,contact:row.id,room:row.conversationId,body,assets,items,valid});if(valid()&&!['accepted','existing'].includes(result.status))setSendStatus('Lệnh chưa được nhận: '+result.status+'. Giữ bản nháp.')}
  catch(e){if(valid())setSendStatus('Chưa nhận lệnh an toàn. Giữ bản nháp.')}
  finally{if(stageCurrent(owner)){sending=false;updateComposer();if(liveSyncDirty)wakeLiveSync(owner)}}
 }
