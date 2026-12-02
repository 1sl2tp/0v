// ACTION-OUTBOX-01 E1 candidate. Isolated adapter; no production transport or credentials.
const NAME='0v-action-outbox-e1',STORE='commands',LOCK=NAME+':store',DRAIN=NAME+':drain';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BYTES=64*1024*1024,MAX_ROWS=16,MAX_ATTEMPTS=8,RECENT_MS=5000,MAX_RECEIPTS=64;
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const scopeOK=s=>s&&uuid.test(s.account)&&typeof s.fence==='string'&&s.fence.length>0&&s.fence.length<=128;
function open(){return new Promise((resolve,reject)=>{const q=indexedDB.open(NAME,1);q.onupgradeneeded=()=>q.result.createObjectStore(STORE,{keyPath:'id'});q.onsuccess=()=>{q.result.onversionchange=()=>q.result.close();resolve(q.result)};q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error('outbox_blocked'))})}
function tx(db,write,fn){return new Promise((resolve,reject)=>{const t=db.transaction(STORE,write?'readwrite':'readonly'),s=t.objectStore(STORE),q=s.getAll();let result,reason;q.onsuccess=()=>{try{result=fn(q.result,s)}catch(e){reason=e;t.abort()}};t.oncomplete=()=>resolve(result);t.onabort=()=>reject(reason||t.error||Error('outbox_abort'));t.onerror=()=>{}})}
async function prepare(s,c){
 if(!scopeOK(s)||!c||!uuid.test(c.contact)||!(uuid.test(c.room)||(c.room===null&&Array.isArray(c.assets)&&c.assets.length===0))||!/^0v:[0-9a-f-]{36}$/.test(c.key)||!uuid.test(c.key.slice(3))||typeof c.body!=='string'||c.body.length>65536||!Array.isArray(c.assets)||c.assets.length>8||(!c.body.trim()&&!c.assets.length))throw Error('outbox_input');
 const assets=[];let bytes=new TextEncoder().encode(c.body).length;
 for(const a of c.assets){if(!uuid.test(a.id)||!(a.blob instanceof Blob)||!['image/png','image/jpeg'].includes(a.blob.type)||a.blob.size<=0||a.blob.size>15*1024*1024||!Number.isInteger(a.width)||!Number.isInteger(a.height)||a.width<1||a.height<1||a.width>4096||a.height>4096||a.width*a.height>4000000)throw Error('outbox_asset');
  const buffer=await a.blob.arrayBuffer(),digest=await hash(buffer);if(a.sha256!==digest)throw Error('outbox_asset_hash');bytes+=a.blob.size;assets.push({id:a.id,buffer,sha256:digest,width:a.width,height:a.height,mime:a.blob.type,size:a.blob.size});
 }
 if(bytes>MAX_BYTES||new Set(assets.map(a=>a.id)).size!==assets.length)throw Error('outbox_bound');
 const fingerprint=await hash(new TextEncoder().encode(JSON.stringify([c.contact,c.room,c.body,assets.map(a=>[a.id,a.sha256,a.width,a.height,a.mime,a.size])])));
 const intentFingerprint=await hash(new TextEncoder().encode(JSON.stringify([c.contact,c.room,c.body,assets.map(a=>[a.sha256,a.width,a.height,a.mime,a.size])])));
 return {id:s.account+':'+c.key,account:s.account,fence:s.fence,key:c.key,contact:c.contact,room:c.room,body:c.body,assets,bytes,fingerprint,intentFingerprint,at:Date.now(),attempts:0,nextAt:0,state:'queued'};
}

// Per-session non-extractable AES-GCM key, persisted in the same origin IDB.
// Protects payload at rest from plaintext inspection, not from hostile same-origin code.
// Never serialize a key or payload to localStorage; revoke deletes the key.
const assetMeta=a=>({id:a.id,sha256:a.sha256,width:a.width,height:a.height,mime:a.mime,size:a.size});
const binding=r=>new TextEncoder().encode(JSON.stringify(['outbox-sealed-v1',r.id,r.account,r.fence,r.key,r.contact,r.room,r.fingerprint,r.intentFingerprint,r.at,r.bytes,r.bodySize,r.assets.map(a=>[a.id,a.sha256,a.width,a.height,a.mime,a.size])]));
async function sealRecord(r,key){
 const body=new TextEncoder().encode(r.body),meta=r.assets.map(assetMeta),plain=new Uint8Array(r.bytes);plain.set(body);
 let offset=body.byteLength;for(const a of r.assets){plain.set(new Uint8Array(a.buffer),offset);offset+=a.size}
 if(offset!==plain.byteLength)throw Error('outbox_corrupt');
 const {body:discard,...rest}=r;const sealed={...rest,assets:meta,bodySize:body.byteLength,sealedVersion:1,iv:crypto.getRandomValues(new Uint8Array(12))};
 sealed.cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:sealed.iv,additionalData:binding(sealed)},key,plain);
 return sealed;
}
async function unsealRecord(r,key){
 if(r.sealedVersion!==1||'body'in r||!(r.cipher instanceof ArrayBuffer)||!Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>MAX_BYTES||r.cipher.byteLength!==r.bytes+16||!(r.iv instanceof Uint8Array)||r.iv.byteLength!==12||!Number.isSafeInteger(r.bodySize)||r.bodySize<0||r.bodySize>r.bytes||!Array.isArray(r.assets)||r.assets.length>8)throw Error('outbox_corrupt');
 try{
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv,additionalData:binding(r)},key,r.cipher),body=new TextDecoder('utf-8',{fatal:true}).decode(plain.slice(0,r.bodySize));let offset=r.bodySize;
  const assets=[];for(const a of r.assets){if('buffer'in a||!Number.isSafeInteger(a.size)||a.size<1||offset+a.size>plain.byteLength)throw Error('outbox_corrupt');const buffer=plain.slice(offset,offset+a.size);offset+=a.size;if(await hash(buffer)!==a.sha256)throw Error('outbox_corrupt');assets.push({...assetMeta(a),blob:new Blob([buffer],{type:a.mime})})}
  if(offset!==plain.byteLength)throw Error('outbox_corrupt');const {cipher,iv,sealedVersion,bodySize,...rest}=r;return {...rest,body,assets};
 }catch{throw Error('outbox_corrupt')}
}
export async function createOutbox({scope,isAuthorized,send,verifyAck,classify,online=()=>navigator.onLine,now=Date.now,onInvalidated=()=>{},onAck=async()=>{}}){
 if(!scopeOK(scope)||![isAuthorized,send,verifyAck,classify,online,now].every(x=>typeof x==='function')||!navigator.locks?.request||!crypto.subtle)throw Error('outbox_unavailable');
 const identity=Object.freeze({...scope}),db=await open(),revocationKey=NAME+':revoked:'+identity.account+':'+identity.fence;let dead=false,flight=null,abort=null;
 const revoked=()=>{try{return localStorage.getItem(revocationKey)!==null}catch{return true}};
 const valid=()=>!dead&&!revoked()&&isAuthorized(identity)===true;
 const revokedRow=rows=>rows.some(r=>r.id===revocationKey);
 const commandRow=r=>r.state!=='revoked-fence'&&r.state!=='acknowledged'&&r.state!=='payload-key';
 const onRevoke=e=>{if(e.key===revocationKey||e.key===null){if(revoked()||e.key===null){dead=true;abort?.abort();try{onInvalidated()}catch{}}}};
 window.addEventListener('storage',onRevoke);
 if(revoked()||await tx(db,false,revokedRow)){window.removeEventListener('storage',onRevoke);db.close();throw Error('outbox_revoked')}
 const requireValid=()=>{if(!valid())throw Error('outbox_scope')};
 const mine=r=>r.account===identity.account&&r.fence===identity.fence;
 const serial=fn=>navigator.locks.request(LOCK,{mode:'exclusive'},fn);
 const keyId=NAME+':key:'+identity.account+':'+identity.fence;
 let payloadKey;
 try{
  requireValid();
  const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  payloadKey=await serial(()=>tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const saved=rows.find(r=>r.id===keyId);
   if(saved){if(!mine(saved)||saved.state!=='payload-key'||!saved.cryptoKey||saved.cryptoKey.extractable!==false||saved.cryptoKey.algorithm?.name!=='AES-GCM')throw Error('outbox_corrupt');return saved.cryptoKey}
   // Do not silently replace an absent key for any outstanding record.
   if(rows.some(r=>mine(r)&&['queued','held'].includes(r.state)))throw Error('outbox_key_missing');
   store.add({id:keyId,account:identity.account,fence:identity.fence,state:'payload-key',cryptoKey:candidate,bytes:0});return candidate
  }));requireValid();
 }catch(e){window.removeEventListener('storage',onRevoke);db.close();throw e}
 const list=async()=>{requireValid();const rows=await tx(db,false,rows=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');return rows.filter(r=>mine(r)&&['queued','held'].includes(r.state)).sort((a,b)=>a.at-b.at)});const out=[];for(const r of rows){requireValid();out.push(await unsealRecord(r,payloadKey));requireValid()}return out};
 async function enqueue(command){
  requireValid();const record=await sealRecord(await prepare(identity,command),payloadKey);requireValid();
  return serial(()=>tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const old=rows.find(r=>r.id===record.id);
   if(old){if(!mine(old)||old.fingerprint!==record.fingerprint)throw Error('outbox_conflict');return old.key}
   // Existing ActionController admits one unconfirmed command per contact. Never bypass it.
   if(rows.some(r=>commandRow(r)&&r.account===identity.account&&r.contact===record.contact))throw Error('outbox_contact_pending');
   if(rows.filter(commandRow).length>=MAX_ROWS||rows.reduce((n,r)=>n+(r.bytes||0),0)+record.bytes>MAX_BYTES)throw Error('outbox_full');
   store.add(record);return record.key;
  }));
 }
 // E2: allocate stable IDs in the same IDB transaction as payload admission.
 // Caller holds existing ActionController's legacy admission lock; no journal write.
 async function admit(intent,stillValid,reservation=null){
  requireValid();if(typeof stillValid!=='function'||!stillValid())throw Error('outbox_scope');
  if(!Array.isArray(intent.assets))throw Error('outbox_input');
  const proposed=await sealRecord(await prepare(identity,{...intent,key:reservation?.key||'0v:'+crypto.randomUUID(),assets:intent.assets.map((a,i)=>({...a,id:reservation?.assetIds?.[i]||crypto.randomUUID()}))}),payloadKey);
  return serial(()=>tx(db,true,(rows,store)=>{
   requireValid();if(revokedRow(rows)||!stillValid())throw Error('outbox_scope');
   const active=rows.filter(commandRow);
   const old=active.find(r=>r.account===identity.account&&r.contact===proposed.contact);
   if(old){if(old.state==='uncertain'||!mine(old)||old.intentFingerprint!==proposed.intentFingerprint||(reservation?.key&&old.key!==reservation.key))throw Error('outbox_contact_pending');return {status:'existing',key:old.key,assetIds:old.assets.map(a=>a.id)}}
   const recent=rows.find(r=>r.state==='acknowledged'&&mine(r)&&r.intentFingerprint===proposed.intentFingerprint&&now()-r.ackAt<RECENT_MS);
   if(recent)return {status:'recent',key:recent.key,assetIds:recent.assetIds};
   for(const r of rows)if(r.state==='acknowledged'&&now()-r.ackAt>=RECENT_MS)store.delete(r.id);
   if(rows.filter(r=>r.state==='acknowledged'&&now()-r.ackAt<RECENT_MS).length>=MAX_RECEIPTS||active.length>=MAX_ROWS||active.reduce((n,r)=>n+r.bytes,0)+proposed.bytes>MAX_BYTES)throw Error('outbox_full');
   const ids=proposed.assets.map(a=>a.id);reservation?.reserve({key:proposed.key,assetIds:ids});store.add({...proposed,atomic:true});return {status:'accepted',key:proposed.key,assetIds:ids};
  }));
 }
 function wake(){
  requireValid();if(!online())return Promise.resolve('offline');if(flight)return flight;
  flight=navigator.locks.request(DRAIN,{mode:'exclusive'},async()=>{requireValid();if(!online())return 'offline';
   const records=await list(),record=records.find(r=>r.state==='queued'&&r.nextAt<=now());if(!record)return 'idle';
   if(!valid()||!online())return 'interrupted';abort=new AbortController();
   // The adapter MUST call only the existing authorized writer; exact key/assets survive uncertainty.
   let ack;try{
    const current=await tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const r=rows.find(x=>x.id===record.id);if(!r||!mine(r)||r.fingerprint!==record.fingerprint)throw Error('outbox_conflict');store.put({...r,attempted:true});return r});
    requireValid();const verified=await unsealRecord(current,payloadKey);requireValid();ack=current.receipt||await send(verified,abort.signal);requireValid();
    if(!current.receipt){if(!ack||!['text','media'].includes(ack.kind)||!uuid.test(ack.id)){if(current.atomic)throw Error('outbox_ack');}else await tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const r=rows.find(x=>x.id===record.id);if(!r||!mine(r)||r.fingerprint!==record.fingerprint)throw Error('outbox_conflict');store.put({...r,receipt:{kind:ack.kind,id:ack.id,...(uuid.test(ack.room)?{room:ack.room}:{})}})})}
    if(!await verifyAck(verified,ack))throw Error('outbox_ack');requireValid();await onAck(verified,ack,valid);requireValid();
    await tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const current=rows.find(r=>r.id===record.id);if(!current||!mine(current)||current.fingerprint!==record.fingerprint)throw Error('outbox_conflict');if(current.atomic)store.put({id:current.id,account:current.account,fence:current.fence,contact:current.contact,room:current.room,key:current.key,intentFingerprint:current.intentFingerprint,assetIds:current.assets.map(a=>a.id),ackAt:now(),bytes:0,state:'acknowledged'});else store.delete(record.id)});
    return 'acknowledged';
   }catch(e){if(!valid())return 'interrupted';
    const transient=classify(e)==='transient';await tx(db,true,(rows,store)=>{requireValid();if(revokedRow(rows))throw Error('outbox_revoked');const current=rows.find(r=>r.id===record.id);if(!current||!mine(current)||current.fingerprint!==record.fingerprint)throw Error('outbox_conflict');const attempts=current.attempts+1;store.put({...current,attempts,state:transient&&attempts<MAX_ATTEMPTS?'queued':'held',nextAt:now()+Math.min(60000,1000*2**Math.min(attempts-1,6))})});return transient&&record.attempts+1<MAX_ATTEMPTS?'retry':'held';
   }finally{abort=null}
  }).finally(()=>{flight=null});return flight;
 }
 async function revoke(){dead=true;abort?.abort();try{localStorage.setItem(revocationKey,'1')}catch{}window.removeEventListener('storage',onRevoke);
  try{await serial(()=>tx(db,true,(rows,store)=>{store.put({id:revocationKey,account:identity.account,fence:identity.fence,state:'revoked-fence',bytes:0});for(const r of rows)if(mine(r)&&commandRow(r)&&r.state!=='uncertain'){if(r.attempted)store.put({id:r.id,account:r.account,fence:r.fence,contact:r.contact,room:r.room,key:r.key,assetIds:r.assets.map(a=>a.id),receipt:r.receipt||null,state:'uncertain',bytes:0});else store.delete(r.id)}else if(mine(r)&&['acknowledged','payload-key'].includes(r.state))store.delete(r.id)}))}finally{payloadKey=null;db.close()}}
 function close(){dead=true;abort?.abort();payloadKey=null;window.removeEventListener('storage',onRevoke);db.close()}
 return Object.freeze({enqueue,admit,list,wake,revoke,close,isActive:valid,matchesAccount:account=>account===identity.account,matchesFence:fence=>fence===identity.fence,reservationFence:()=>identity.fence});
}
