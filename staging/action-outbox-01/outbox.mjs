// ACTION-OUTBOX-01 E1 candidate. Isolated adapter; no production transport or credentials.
const NAME='0v-action-outbox-e1',STORE='commands',LOCK=NAME+':store',DRAIN=NAME+':drain';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BYTES=64*1024*1024,MAX_ROWS=16,MAX_ATTEMPTS=8,RECENT_MS=5000,MAX_RECEIPTS=64;
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const scopeOK=s=>s&&uuid.test(s.account)&&typeof s.fence==='string'&&s.fence.length>0&&s.fence.length<=128;
function open(){return new Promise((resolve,reject)=>{const q=indexedDB.open(NAME,1);q.onupgradeneeded=()=>q.result.createObjectStore(STORE,{keyPath:'id'});q.onsuccess=()=>{q.result.onversionchange=()=>q.result.close();resolve(q.result)};q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error('outbox_blocked'))})}
function tx(db,write,fn){return new Promise((resolve,reject)=>{const t=db.transaction(STORE,write?'readwrite':'readonly'),s=t.objectStore(STORE),q=s.getAll();let result,reason;q.onsuccess=()=>{try{result=fn(q.result,s)}catch(e){reason=e;t.abort()}};t.oncomplete=()=>resolve(result);t.onabort=()=>reject(reason||t.error||Error('outbox_abort'));t.onerror=()=>{}})}
async function prepare(s,c){
 if(!scopeOK(s)||!c||!uuid.test(c.contact)||!uuid.test(c.room)||!/^0v:[0-9a-f-]{36}$/.test(c.key)||!uuid.test(c.key.slice(3))||typeof c.body!=='string'||c.body.length>65536||!Array.isArray(c.assets)||c.assets.length>8||(!c.body.trim()&&!c.assets.length))throw Error('outbox_input');
 const assets=[];let bytes=new TextEncoder().encode(c.body).length;
 for(const a of c.assets){if(!uuid.test(a.id)||!(a.blob instanceof Blob)||!['image/png','image/jpeg'].includes(a.blob.type)||a.blob.size<=0||a.blob.size>15*1024*1024||!Number.isInteger(a.width)||!Number.isInteger(a.height)||a.width<1||a.height<1||a.width>4096||a.height>4096||a.width*a.height>4000000)throw Error('outbox_asset');
  const buffer=await a.blob.arrayBuffer(),digest=await hash(buffer);if(a.sha256!==digest)throw Error('outbox_asset_hash');bytes+=a.blob.size;assets.push({id:a.id,buffer,sha256:digest,width:a.width,height:a.height,mime:a.blob.type,size:a.blob.size});
 }
 if(bytes>MAX_BYTES||new Set(assets.map(a=>a.id)).size!==assets.length)throw Error('outbox_bound');
 const fingerprint=await hash(new TextEncoder().encode(JSON.stringify([c.contact,c.room,c.body,assets.map(a=>[a.id,a.sha256,a.width,a.height,a.mime,a.size])])));
 const intentFingerprint=await hash(new TextEncoder().encode(JSON.stringify([c.contact,c.room,c.body,assets.map(a=>[a.sha256,a.width,a.height,a.mime,a.size])])));
 return {id:s.account+':'+c.key,account:s.account,fence:s.fence,key:c.key,contact:c.contact,room:c.room,body:c.body,assets,bytes,fingerprint,intentFingerprint,at:Date.now(),attempts:0,nextAt:0,state:'queued'};
}
export async function createOutbox({scope,isAuthorized,send,verifyAck,classify,online=()=>navigator.onLine,now=Date.now}){
 if(!scopeOK(scope)||![isAuthorized,send,verifyAck,classify,online,now].every(x=>typeof x==='function')||!navigator.locks?.request||!crypto.subtle)throw Error('outbox_unavailable');
 const identity=Object.freeze({...scope}),db=await open();let dead=false,flight=null,abort=null;
 const valid=()=>!dead&&isAuthorized(identity)===true;
 const requireValid=()=>{if(!valid())throw Error('outbox_scope')};
 const mine=r=>r.account===identity.account&&r.fence===identity.fence;
 const serial=fn=>navigator.locks.request(LOCK,{mode:'exclusive'},fn);
 const list=async()=>{requireValid();const rows=await tx(db,false,rows=>{requireValid();return rows.filter(r=>mine(r)&&r.state!=='acknowledged').sort((a,b)=>a.at-b.at)});const out=[];for(const r of rows){requireValid();const assets=[];for(const a of r.assets){if(!(a.buffer instanceof ArrayBuffer)||a.buffer.byteLength!==a.size||await hash(a.buffer)!==a.sha256)throw Error('outbox_corrupt');requireValid();const {buffer,...meta}=a;assets.push({...meta,blob:new Blob([buffer],{type:a.mime})});}out.push({...r,assets})}requireValid();return out};
 async function enqueue(command){
  requireValid();const record=await prepare(identity,command);requireValid();
  return serial(()=>tx(db,true,(rows,store)=>{requireValid();const old=rows.find(r=>r.id===record.id);
   if(old){if(!mine(old)||old.fingerprint!==record.fingerprint)throw Error('outbox_conflict');return old.key}
   // Existing ActionController admits one unconfirmed command per contact. Never bypass it.
   if(rows.some(r=>r.state!=='acknowledged'&&r.account===identity.account&&r.contact===record.contact))throw Error('outbox_contact_pending');
   if(rows.filter(r=>r.state!=='acknowledged').length>=MAX_ROWS||rows.reduce((n,r)=>n+(r.bytes||0),0)+record.bytes>MAX_BYTES)throw Error('outbox_full');
   store.add(record);return record.key;
  }));
 }
 // E2: allocate stable IDs in the same IDB transaction as payload admission.
 // Caller holds existing ActionController's legacy admission lock; no journal write.
 async function admit(intent,stillValid){
  requireValid();if(typeof stillValid!=='function'||!stillValid())throw Error('outbox_scope');
  if(!Array.isArray(intent.assets))throw Error('outbox_input');
  const proposed=await prepare(identity,{...intent,key:'0v:'+crypto.randomUUID(),assets:intent.assets.map(a=>({...a,id:crypto.randomUUID()}))});
  return serial(()=>tx(db,true,(rows,store)=>{
   requireValid();if(!stillValid())throw Error('outbox_scope');
   const active=rows.filter(r=>r.state!=='acknowledged');
   const old=active.find(r=>r.account===identity.account&&r.contact===proposed.contact);
   if(old){if(!mine(old)||old.intentFingerprint!==proposed.intentFingerprint)throw Error('outbox_contact_pending');return {status:'existing',key:old.key,assetIds:old.assets.map(a=>a.id)}}
   const recent=rows.find(r=>r.state==='acknowledged'&&mine(r)&&r.intentFingerprint===proposed.intentFingerprint&&now()-r.ackAt<RECENT_MS);
   if(recent)return {status:'recent',key:recent.key,assetIds:recent.assetIds};
   for(const r of rows)if(r.state==='acknowledged'&&now()-r.ackAt>=RECENT_MS)store.delete(r.id);
   if(rows.filter(r=>r.state==='acknowledged'&&now()-r.ackAt<RECENT_MS).length>=MAX_RECEIPTS||active.length>=MAX_ROWS||active.reduce((n,r)=>n+r.bytes,0)+proposed.bytes>MAX_BYTES)throw Error('outbox_full');
   store.add({...proposed,atomic:true});return {status:'accepted',key:proposed.key,assetIds:proposed.assets.map(a=>a.id)};
  }));
 }
 function wake(){
  requireValid();if(!online())return Promise.resolve('offline');if(flight)return flight;
  flight=navigator.locks.request(DRAIN,{mode:'exclusive'},async()=>{requireValid();if(!online())return 'offline';
   const records=await list(),record=records.find(r=>r.state==='queued'&&r.nextAt<=now());if(!record)return 'idle';
   if(!valid()||!online())return 'interrupted';abort=new AbortController();
   // The adapter MUST call only the existing authorized writer; exact key/assets survive uncertainty.
   let ack;try{ack=await send(record,abort.signal);requireValid();if(!await verifyAck(record,ack))throw Error('outbox_ack');requireValid();
    await tx(db,true,(rows,store)=>{requireValid();const current=rows.find(r=>r.id===record.id);if(!current||!mine(current)||current.fingerprint!==record.fingerprint)throw Error('outbox_conflict');if(current.atomic)store.put({id:current.id,account:current.account,fence:current.fence,contact:current.contact,room:current.room,key:current.key,intentFingerprint:current.intentFingerprint,assetIds:current.assets.map(a=>a.id),ackAt:now(),bytes:0,state:'acknowledged'});else store.delete(record.id)});
    return 'acknowledged';
   }catch(e){if(!valid())return 'interrupted';
    const transient=classify(e)==='transient';await tx(db,true,(rows,store)=>{requireValid();const current=rows.find(r=>r.id===record.id);if(!current||!mine(current)||current.fingerprint!==record.fingerprint)throw Error('outbox_conflict');const attempts=current.attempts+1;store.put({...current,attempts,state:transient&&attempts<MAX_ATTEMPTS?'queued':'held',nextAt:now()+Math.min(60000,1000*2**Math.min(attempts-1,6))})});return transient&&record.attempts+1<MAX_ATTEMPTS?'retry':'held';
   }finally{abort=null}
  }).finally(()=>{flight=null});return flight;
 }
 async function revoke(){dead=true;abort?.abort();await serial(()=>tx(db,true,(rows,store)=>{for(const r of rows)if(r.account===identity.account)store.delete(r.id)}));db.close()}
 function close(){dead=true;abort?.abort();db.close()}
 return Object.freeze({enqueue,admit,list,wake,revoke,close,matchesAccount:account=>account===identity.account});
}
