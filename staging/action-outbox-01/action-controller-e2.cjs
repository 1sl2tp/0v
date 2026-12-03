// Build only an isolated fixture from the exact production ActionController source.
// Never loads production SDK or installs a second writer.
const fs=require('node:fs'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const start=html.indexOf('const ActionController=(()=>{'),end=html.indexOf('\nconst MediaController={',start);
assert.ok(start>=0&&end>start);
let source=html.slice(start,end);
const anchor=' return Object.freeze({claim,busy,release,runText,runMedia,textPending,pendingKind,pendingRecord,reconcileLegacy,retireLegacy});';
assert.equal(source.split(anchor).length,2);
source=source.replace(anchor,`
 const outboxPayload=({room,body,assets})=>assets.length?JSON.stringify(['media-v1',room,body,assets.map(x=>[x.sha256,x.blob.size,x.blob.type,x.width,x.height])]):body;
 const outboxDigest=(e,salt,payload)=>digest(e.crypto,JSON.stringify([salt,'durable-outbox-v2',payload]));
 async function admitOutbox({account,contact,room,body,assets=[],valid,outbox},e=env()){
  if(!outbox?.matchesAccount(account)||!e.storage||!e.locks?.request||!e.crypto?.subtle||!valid())return {status:'stale'};
  const k=await scopeKey(e,account,contact);
  return e.locks.request(journalName+':'+k,{mode:'exclusive',ifAvailable:true},async lock=>{
   if(!lock)return {status:'busy'};
   return e.locks.request(journalName,{mode:'exclusive'},async()=>{
    if(!valid())return {status:'stale'};
    const records=readJournal(e.storage),old=records[k],payload=outboxPayload({room,body,assets}),salt=old?.salt||e.crypto.randomUUID();
    const fenceHash=await outboxDigest(e,salt,payload),legacyHash=await digest(e.crypto,JSON.stringify([salt,payload]));
    if(!valid())return {status:'stale'};
    if(old?.ackAt===null){
     if(old.outboxV2!==true||!outbox.matchesFence(old.outboxFence)||old.fingerprint!==fenceHash||(old.assetIds?.length||0)!==assets.length)return {status:'legacy-unknown'};
     // A crash between journal reservation and IDB completion recovers only the exact reserved IDs.
     // An uncertain revoked IDB record remains blocked by outbox.admit.
     return outbox.admit({contact,room,body,assets},valid,{key:old.key,assetIds:old.assetIds||[],reserve:()=>{}});
    }
    if(old&&e.now()-old.ackAt<recentMs&&old.fingerprint===legacyHash&&(old.assetIds?.length||0)===assets.length)return {status:'recent-legacy',key:old.key,assetIds:old.assetIds||[]};
    for(const [id,r] of Object.entries(records))if(id!==k&&r.ackAt!==null&&e.now()-r.ackAt>=recentMs)delete records[id];
    if(!old&&Object.keys(records).length>=maxRecords)return {status:'full'};
    return outbox.admit({contact,room,body,assets},valid,{reserve:({key,assetIds})=>{
     if(!valid())throw Error('action_scope');
     const marker={key,salt,fingerprint:fenceHash,at:e.now(),ackAt:null,outboxV2:true,outboxFence:outbox.reservationFence(),...(assetIds.length?{assetIds}:{})};
     if(!recordOK(marker))throw Error('action_journal_invalid_command');
     // Old v13.310 cannot match this domain-separated fingerprint and cannot allocate another ID.
     // Reserve synchronously before IDB add. If either store fails, the reserved ID is recoverable.
     records[k]=marker;e.storage.setItem(journalName,JSON.stringify(records));
    }});
   });
  });
 }
 async function acknowledgeOutbox(record,valid,e=env()){
  const k=await scopeKey(e,record.account,record.contact),payload=outboxPayload(record);
  return e.locks.request(journalName+':'+k,{mode:'exclusive'},()=>e.locks.request(journalName,{mode:'exclusive'},async()=>{
   if(!valid())throw Error('action_scope');
   const records=readJournal(e.storage),old=records[k];
   if(!old||old.key!==record.key||old.outboxV2!==true||old.outboxFence!==record.fence)throw Error('action_journal_conflict');
   const fenceHash=await outboxDigest(e,old.salt,payload),legacyHash=await digest(e.crypto,JSON.stringify([old.salt,payload]));
   if(!valid())throw Error('action_scope');
   if(old.ackAt!==null){if(old.fingerprint!==legacyHash)throw Error('action_journal_conflict');return}
   if(old.fingerprint!==fenceHash)throw Error('action_journal_conflict');
   records[k]={...old,fingerprint:legacyHash,ackAt:Math.max(old.at,e.now())};e.storage.setItem(journalName,JSON.stringify(records));
  }));
 }

 return Object.freeze({claim,busy,release,runText,runMedia,textPending,pendingKind,pendingRecord,reconcileLegacy,retireLegacy,admitOutbox,acknowledgeOutbox});
 `);
module.exports=source+'\nwindow.ActionController=ActionController;';
