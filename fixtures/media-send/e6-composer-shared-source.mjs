// STAGING SOURCE TRANSFORM ONLY. Never write a production index or deploy.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
export function buildComposerSource(raw){
 assert.equal(createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex"),"e876e2c0db66db052a40f5f763f8a1444ad6afad","exact E3k HTML required");
 let s=raw.toString();
 const replace=(a,b)=>{assert.equal(s.split(a).length,2,"exact composer anchor");s=s.replace(a,()=>b)};
 replace(" const assetIdsOK=ids=>",` const sharedKeyOK=k=>typeof k==='string'&&/^0v:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(k);
 const sharedKey=crypto=>'0v:'+crypto.randomUUID().replace(/^(.{14})4/,(_,prefix)=>prefix+'8');
 const sharedSpecOK=(x,count)=>!!x&&(x.mode==='offer'?assetId.test(x.targetSession)&&Object.keys(x).length===2:x.mode==='receive'&&Object.keys(x).length===3&&sharedKeyOK(x.key)&&assetIdsOK(x.assetIds)&&x.assetIds.length===count);
 const assetIdsOK=ids=>`);
 replace("&&(r.assetIds===undefined||assetIdsOK(r.assetIds));",`&&(r.assetIds===undefined||assetIdsOK(r.assetIds))&&(!r.shared||(sharedKeyOK(r.key)&&assetIdsOK(r.assetIds)&&['offer','receive'].includes(r.shared.mode)&&['new','issued','transferred','received'].includes(r.shared.stage)&&(r.shared.mode==='offer'?assetId.test(r.shared.targetSession)&&r.shared.stage!=='received':r.shared.stage==='received'&&r.shared.targetSession===null)));`);
 replace("async function runMedia({account,contact,room,body,images,priorKey=null,priorAt=null,valid,sessionValid},execute,e=env())","async function runMedia({account,contact,room,body,images,priorKey=null,priorAt=null,valid,sessionValid,shared=null},execute,e=env())");
 replace("  return runText({account,contact,body:payload,assetCount:images.length,priorKey,priorAt,valid,sessionValid},execute,e);",`  if(shared&&!sharedSpecOK(shared,images.length))throw Error('invalid_shared_intent');
  return runText({account,contact,body:payload,assetCount:images.length,priorKey,priorAt,valid,sessionValid,shared},execute,e);`);
 replace("async function runText({account,contact,body,assetCount=0,priorKey=null,priorAt=null,valid,sessionValid},execute,e=env())","async function runText({account,contact,body,assetCount=0,priorKey=null,priorAt=null,valid,sessionValid,shared=null},execute,e=env())");
 replace("    if(old&&old.ackAt===null){",`    const matchesShared=r=>!shared?!r.shared:shared.mode==='offer'?r.shared?.mode==='offer'&&r.shared.targetSession===shared.targetSession:r.shared?.mode==='receive'&&r.key===shared.key&&JSON.stringify(r.assetIds)===JSON.stringify(shared.assetIds);
    if(old&&old.ackAt===null){
     if(!matchesShared(old))return {status:'conflict'};`);
 replace("    if(same&&priorKey===old.key)return {command:old};",`    if(same&&priorKey===old.key&&matchesShared(old))return {command:old};
    if(shared?.mode==='receive'&&old?.key===shared.key)return same&&matchesShared(old)?{command:old}:{status:'conflict'};`);
 replace("    const command={key:priorKey||'0v:'+e.crypto.randomUUID(),salt,fingerprint,at:priorAt||now,ackAt:null,...(assetCount?{assetIds:Array.from({length:assetCount},()=>e.crypto.randomUUID())}:{})};",`    if(shared&&priorKey)return {status:'conflict'};
    const command={key:shared?.mode==='receive'?shared.key:shared?.mode==='offer'?sharedKey(e.crypto):priorKey||'0v:'+e.crypto.randomUUID(),salt,fingerprint,at:priorAt||now,ackAt:null,...(assetCount?{assetIds:shared?.mode==='receive'?[...shared.assetIds]:Array.from({length:assetCount},()=>e.crypto.randomUUID())}:{}),...(shared?{shared:{mode:shared.mode,stage:shared.mode==='offer'?'new':'received',targetSession:shared.mode==='offer'?shared.targetSession:null}}:{})};`);
 replace("   await execute(command,acknowledge);",`   const advanceShared=stage=>e.locks.request(journalName,{mode:'exclusive'},()=>{
    if(!sessionValid()||!valid()||command.shared?.mode!=='offer')throw Error('action_scope');
    const records=readJournal(e.storage),r=records[k];
    if(!r||r.key!==command.key||r.fingerprint!==command.fingerprint||r.shared?.mode!=='offer'||r.shared.targetSession!==command.shared.targetSession||!((r.shared.stage==='new'&&stage==='issued')||(r.shared.stage==='issued'&&stage==='transferred')||r.shared.stage===stage))throw Error('shared_state');
    records[k]={...r,shared:{...r.shared,stage}};e.storage.setItem(journalName,JSON.stringify(records));
   });
   await execute(command,acknowledge,advanceShared);`);
 replace(" async function sendOwnerMedia(approval=null){",` async function sendOwnerMedia(approval=null,shared=null){
  // The staged explicit transfer is never invoked on production or ordinary send.
  if(shared&&!(location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('sharedintent')==='1'))return;
  if(shared)shared=Object.freeze({...shared,...(shared.assetIds?{assetIds:Object.freeze([...shared.assetIds])}:{})});`);
 replace("const selection=JSON.stringify([prior?.client_id||null,items.map(x=>x.key)]);","const selection=JSON.stringify([prior?.client_id||null,items.map(x=>x.key),shared]);");
 replace("selection===JSON.stringify([mediaPending.get(id)?.client_id||null,DraftMedia.list(id).map(x=>x.key)]))void sendOwnerMedia({ticket,selection})","selection===JSON.stringify([mediaPending.get(id)?.client_id||null,DraftMedia.list(id).map(x=>x.key),shared]))void sendOwnerMedia({ticket,selection},shared)");
 replace("  let confirmed=false;\n  try{\n   const images=prior?prior.images:[];","  let confirmed=false,transfer=null;\n  try{\n   const images=prior?prior.images:[];");
 replace("priorAt:prior?.at||null,valid,sessionValid:current},async(command,acknowledge)=>{","priorAt:prior?.at||null,valid,sessionValid:current,shared},async(command,acknowledge,advanceShared)=>{");
 replace("   if(!batch.paths){\n    const ticket=await mediaRequest",`   if(command.shared?.mode==='offer'){
    if(!valid())throw Error('action_scope');
    if(command.shared.stage==='new'){
     const issued=await mediaRequest(owner,contact,batch,'issue',{room,client_id:batch.client_id,body:batch.body,images:batch.images});
     if(issued.client_id!==batch.client_id)throw Error('shared_issue_ack');
     await advanceShared('issued');
    }
    if(command.shared.stage!=='transferred'){
     if(!valid())throw Error('action_scope');
     const grant=await mediaRequest(owner,contact,batch,'handoff',{room,client_id:batch.client_id,target_session:command.shared.targetSession});
     if(grant.transferred!==true)throw Error('shared_handoff_denied');
     await advanceShared('transferred');
    }
    // No ticket, upload, finish, or fake sent bubble on the offering device.
    transfer=Object.freeze({mode:'receive',key:command.key,assetIds:Object.freeze([...command.assetIds])});
    if(valid())setSendStatus('Đã chuyển quyền gửi. Chờ thiết bị nhận xác nhận tin; không gửi thêm.');
    return;
   }
   if(!batch.paths){
    const ticket=await mediaRequest`);
 replace("   });\n   if(current()&&selected===id&&outcome!=='executed'","   });\n   if(transfer)return transfer;\n   if(current()&&selected===id&&outcome!=='executed'");
 // Extract only the modified owners for execution by the isolated integration harness.
 // Never publish modified HTML or its real endpoint as a test page.
 const a=s.indexOf("const ActionController=(()=>{"),b=s.indexOf("const MediaController=",a);
 const c=s.indexOf(" async function sendOwnerMedia(approval=null,shared=null){"),d=s.indexOf(" async function signout(){",c);
 const m=s.indexOf(" async function mediaRequest(");
 assert(a>=0&&b>a&&m>0&&c>m&&d>c);
 return {action:s.slice(a,b),mediaRequest:s.slice(m,c),composer:s.slice(c,d),html:s};
}
