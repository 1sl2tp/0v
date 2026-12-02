// Build only an isolated fixture from the exact production ActionController source.
// Never loads production SDK or installs a second writer.
const fs=require('node:fs'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const start=html.indexOf('const ActionController=(()=>{'),end=html.indexOf('\nconst MediaController={',start);
assert.ok(start>=0&&end>start);
let source=html.slice(start,end);
const anchor=' return Object.freeze({claim,busy,release,runText,runMedia,textPending,pendingKind});';
assert.equal(source.split(anchor).length,2);
source=source.replace(anchor,`
 async function admitOutbox({account,contact,room,body,assets=[],valid,outbox},e=env()){
  if(!outbox?.matchesAccount(account)||!e.storage||!e.locks?.request||!e.crypto?.subtle||!valid())return {status:'stale'};
  const k=await scopeKey(e,account,contact);
  return e.locks.request(journalName+':'+k,{mode:'exclusive',ifAvailable:true},async lock=>{
   if(!lock)return {status:'busy'};
   return e.locks.request(journalName,{mode:'exclusive'},async()=>{
    if(!valid())return {status:'stale'};
    const old=readJournal(e.storage)[k];
    if(old?.ackAt===null)return {status:'legacy-unknown'};
    if(old&&e.now()-old.ackAt<recentMs){
     const payload=assets.length?JSON.stringify(['media-v1',room,body,assets.map(x=>[x.sha256,x.blob.size,x.blob.type,x.width,x.height])]):body;
     const fingerprint=await digest(e.crypto,JSON.stringify([old.salt,payload]));
     if(old.fingerprint===fingerprint&&(old.assetIds?.length||0)===assets.length)return {status:'recent-legacy'};
    }
    if(!valid())return {status:'stale'};
    return outbox.admit({contact,room,body,assets},valid);
   });
  });
 }
 return Object.freeze({claim,busy,release,runText,runMedia,textPending,pendingKind,admitOutbox});
 `);
module.exports=source+'\nwindow.ActionController=ActionController;';
