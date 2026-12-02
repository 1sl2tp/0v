'use strict';
const {webcrypto}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
// Test-only authority. No production endpoint, persistence or writer.
function sharedIntentFixture({authorize, owner}){
 const intents=new Map();
 const deny=()=>{throw Error('denied')};
 function scope(session, target){const actor=authorize(session,target);if(!actor)deny();return actor}
 function get(session,id){const rec=intents.get(id);if(!rec||scope(session,rec.target)!==rec.actor||!rec.sessions.has(session))deny();return rec}
 function issue(session,target,kind,body,images=[]){
  const actor=scope(session,target);
  if(!['text','media'].includes(kind)||typeof body!=='string'||(kind==='text'?images.length!==0:images.length<1||images.length>8))throw Error('invalid intent');
  const manifest=structuredClone(images);
  const id='0v:'+webcrypto.randomUUID();
  const rec={actor,target:structuredClone(target),kind,body,manifest,assetIds:manifest.map(()=>webcrypto.randomUUID()),sessions:new Set([session]),busy:false,ack:null};
  intents.set(id,rec);return id;
 }
 function handoff(session,id,recipientSession){const rec=get(session,id);if(scope(recipientSession,rec.target)!==rec.actor)deny();rec.sessions.add(recipientSession)}
 async function submit(session,id,body,images=[]){
  const rec=get(session,id);
  if(body!==rec.body||!isDeepStrictEqual(images,rec.manifest))throw Error('intent mismatch');
  get(session,id);
  if(rec.ack)return {status:'committed',ack:structuredClone(rec.ack)};
  if(rec.busy)return {status:'busy'};
  rec.busy=true;
  try{
   const ack=await owner({actor:rec.actor,target:structuredClone(rec.target),kind:rec.kind,client_id:id,body:rec.body,images:rec.manifest.map((image,i)=>({...structuredClone(image),id:rec.assetIds[i]}))});
   if(!ack||ack.message?.client_id!==id||ack.message?.conversation_id!==rec.target.room||ack.message?.sender_account_id!==rec.actor||ack.message?.body!==rec.body||typeof ack.message?.id!=='string'||!ack.message.id||!Array.isArray(ack.media)||ack.media.length!==rec.assetIds.length||!ack.media.every((m,i)=>m.id===rec.assetIds[i]&&m.message_id===ack.message.id&&m.conversation_id===rec.target.room&&m.content_hash===rec.manifest[i].sha256))throw Error('invalid ACK');
   rec.ack=structuredClone(ack);get(session,id);return {status:'committed',ack:structuredClone(ack)};
  }finally{rec.busy=false}
 }
 return {issue,handoff,submit};
}

module.exports={sharedIntentFixture};
