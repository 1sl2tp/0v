// Test-only source transform: exact release runtime, no production file mutation.
const fs=require('node:fs'),assert=require('node:assert/strict');
const bridge=require('./action-controller-e2.cjs');
function once(s,a,b){assert.equal(s.split(a).length,2,'missing/ambiguous source anchor '+a.slice(0,90));return s.replace(a,()=>b)}
function build(){
 let html=fs.readFileSync('index.html','utf8');
 const start=html.indexOf('const ActionController=(()=>{'),end=html.indexOf('\nconst MediaController={',start);assert.ok(start>=0&&end>start);
 const core=fs.readFileSync('staging/action-outbox-01/outbox.mjs','utf8').replace('export async function createOutbox','async function createOutbox');
 const session=fs.readFileSync('staging/action-outbox-01/session-e2.mjs','utf8').replace('export function createOutboxSession','function createOutboxSession');
 html=html.slice(0,start)+'const StageOutbox=(()=>{'+core+'\n'+session+'\nreturn {createOutbox,createOutboxSession}})();\n'+bridge.replace('\nwindow.ActionController=ActionController;','')+html.slice(end);
 // Preserve client_id in read projection solely for pending/canonical dedup.
 html=once(html,'mine:row.sender_account_id===s.accountId,date:Date.parse(row.created_at)','mine:row.sender_account_id===s.accountId,clientId:typeof row.client_id==="string"?row.client_id:null,date:Date.parse(row.created_at)');
 const stage=fs.readFileSync('staging/action-outbox-01/composer-e2-adapter.js','utf8');
 html=once(html,' const mediaPending=new Map();',' const mediaPending=new Map();\n'+stage);
 html=once(html,' function clear(){draftOwner=null;',' function clear(){stageStop(false);draftOwner=null;');
 html=once(html,' async function signout(){eraseBillProgress();',' async function signout(){await stageStop(true);eraseBillProgress();');
 html=once(html,"if(event==='SIGNED_OUT'){eraseBillProgress();","if(event==='SIGNED_OUT'){void stageStop(true);eraseBillProgress();");
 html=once(html,'saveView();eraseBillProgress();clear();bootStatus.textContent=','saveView();await stageStop(true);eraseBillProgress();clear();bootStatus.textContent=');
 html=once(html,'await loadDirectory();if(scope!==captured)return;if(packageEnabled)','await loadDirectory();if(scope!==captured)return;if(!standaloneBills)await stageStart(captured);if(scope!==captured)return;if(packageEnabled)');
 html=once(html,' const id=contact.id,previous=pending.get(id);',' if(!standaloneBills)return stageAdmit(owner,contact,body,[]);\n const id=contact.id,previous=pending.get(id);');
 html=once(html," const route=navigationEpoch,lease=ActionController.claim(owner,'media:'+id);"," if(!standaloneBills)return stageAdmit(owner,contact,body,items);\n const route=navigationEpoch,lease=ActionController.claim(owner,'media:'+id);");
 html=once(html,'const valid=()=>scope===owner&&owner.approved&&rows.some(r=>r.id===contact.id&&r.conversationId===batch.room);','const valid=()=>scope===owner&&owner.approved&&(!owner.outboxFence||stageCurrent(owner))&&rows.some(r=>r.id===contact.id&&r.conversationId===batch.room);');
 html=once(html,'const {data,error}=await client.auth.getSession();const token=data?.session?.access_token;','const {data,error}=await client.auth.getSession();const token=data?.session?.access_token;if(owner.outboxFence&&stageFence(token)!==owner.outboxFence)throw Error("outbox_scope");');
 html=once(html,'...(local?.message?[local.message]:[])]),projection=','...(local?.message?[local.message]:[]),...stageMessages(row,snapshot)]),projection=');
 html=once(html,'const parts=assets.filter(x=>x.message_id===msg.id);const known=','const parts=assets.filter(x=>x.message_id===msg.id),localMedia=stageMedia(msg.id);const known=');
 html=once(html,"+(callback?'|callback':''),previous=existing.get(msg.id);","+(callback?'|callback':'')+(localMedia.length?'|local:'+localMedia.map(a=>a.id).join(','):''),previous=existing.get(msg.id);");
 html=once(html,'Message.create({text:msg.text||fallback,time:shownTime,mine:msg.mine,day:date,attachments:parts,known});node.dataset.liveSignature=signature;','Message.create({text:msg.text||(localMedia.length?"":fallback),time:shownTime,mine:msg.mine,day:date,attachments:localMedia.length?localMedia:parts,known});if(localMedia.length){for(const g of MediaController.groupParts(localMedia)){const frame=MediaController.frameGallery(g.images,(ratio,i)=>MediaController.tile(g.images[i],ratio),true);frame.grid.dataset.outboxPreview="true";node.insertBefore(frame.grid,node.lastElementChild)}}node.dataset.liveSignature=signature;');
 html=once(html,'node.dataset.liveContent=Message.describe(msg,parts,known).kind;','node.dataset.liveContent=Message.describe(msg,localMedia.length?localMedia:parts,known).kind;');
 html=once(html,'if(msg.id.startsWith(\'pending:\'))node.dataset.livePending=\'true\';','if(msg.id.startsWith(\'pending:\')){node.dataset.livePending=\'true\';if(stageRecords.has(msg.id)){node.dataset.outboxState=stageRecords.get(msg.id).state;node.lastElementChild.textContent=stageRecords.get(msg.id).state==="held"?"Chưa xác nhận":"Đang gửi"}}');
 html=once(html,'if(pending.get(row.id)?.message)renderLiveSnapshot','if(pending.get(row.id)?.message||stageMessages(row,{msgs:[],assets:[]}).length)renderLiveSnapshot');
 // Only this generated HTML is served by the intercepting test. No production URL opt-in.
 return html;
}
module.exports=build;