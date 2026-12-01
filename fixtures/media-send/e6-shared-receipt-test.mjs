// Generate only the issuer-reconciliation tests, reusing local setup/adapter.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {addReceiptHandler} from "./receipt-source.mjs";
const file=process.argv[2],handler=process.argv[3];let s=readFileSync(file,"utf8");
const once=(a,b)=>{assert.equal(s.split(a).length,2,"receipt test anchor");s=s.replace(a,()=>b)};
once('import {buildAdmissionSQL,sharedKey} from "./admission.mjs";','import {buildAdmissionSQL,sharedKey} from "./admission.mjs";\nimport {addReceiptSQL,addReceiptComposer} from "./receipt-source.mjs";');
once('buildAdmissionSQL(source)+";commit;"','addReceiptSQL(buildAdmissionSQL(source))+";commit;"');
once('const extracted=buildComposerSource(readFileSync(process.env.COMPOSER_SOURCE));','const extracted=buildComposerSource(readFileSync(process.env.COMPOSER_SOURCE));extracted.composer=addReceiptComposer(extracted.composer);');
const begin=s.indexOf(" const countCalls=(d,route)=>"),end=s.lastIndexOf("}finally{globalThis.fetch=actualFetch}");
assert(begin>0&&end>begin);
const tests=`
 assert.equal(counts(),"0,0,0");
 const a=makeDevice(actual.tokenA),offer={mode:'offer',targetSession:B};
 const capsule=await a.api.sendOwnerMedia(null,offer);assert(capsule);
 assert.deepEqual(a.calls,['issue','handoff']);
 const req={room,client_id:capsule.key},read=(token)=>run(token,'receipt',req);
 assert.equal((await run(actual.tokenA,'receipt',{room,client_id:sharedKey()})).status,403);
 assert.equal((await read(actual.tokenB)).status,403);
 assert.equal((await read(actual.aal1)).status,403);
 assert.equal((await read(actual.forged)).status,401);
 const pending=await read(actual.tokenA);assert.equal(pending.status,200);assert.deepEqual(await pending.json(),{ok:true,state:'pending'});
 const a2=makeDevice(actual.tokenA,a.storage);
 assert.deepEqual(await a2.api.sendOwnerMedia(null,offer),capsule);
 assert.deepEqual(a2.calls,['receipt']);assert.equal(counts(),"0,0,0");assert.equal(a2.draft.value,prep.body);
 // Holder commits but loses the response. Issuer still must read canonical ACK.
 const b=makeDevice(actual.tokenB);await b.api.sendOwnerMedia(null,capsule);
 assert.deepEqual(b.calls,['prepare','upload','upload','finish']);assert.equal(counts(),"1,2,1");
 const before=reads;
 // An issuer cannot finish the holder ticket. Receipt is the only read path.
 assert.equal((await run(actual.tokenA,'finish',req)).status,403);
 assert.equal((await read(actual.tokenB)).status,403);
 const ack=await read(actual.tokenA);assert.equal(ack.status,200);
 const value=await ack.json();assert.equal(value.state,'committed');
 assert.equal(value.ack.message.client_id,capsule.key);
 assert.deepEqual(value.ack.media.map(x=>x.id),capsule.assetIds);
 const keyWhere="actor="+q(actor)+" and client_id="+q(capsule.key);
 assert.deepEqual(value.ack,JSON.parse(sql("select receipt from v21_private.media_0v_ticket_e5 where "+keyWhere)));
 // Changed contact revision and deleted media must not acknowledge.
 sql("update public.v21_accounts set version=2 where id="+q(peer));assert.equal((await read(actual.tokenA)).status,403);
 sql("update public.v21_accounts set version=1 where id="+q(peer));
 sql("update public.v21_media_assets set deleted_at=clock_timestamp() where id="+q(capsule.assetIds[0]));
 assert.equal((await read(actual.tokenA)).status,403);
 const a3=makeDevice(actual.tokenA,a.storage);await a3.api.sendOwnerMedia(null,offer);
 assert.deepEqual(a3.calls,['receipt']);assert.equal(a3.draft.value,prep.body);assert.equal(a3.items.length,2);
 const journal=()=>JSON.parse(a.storage.getItem('0v.action.text.v1'));
 assert.equal(Object.values(journal())[0].ackAt,null);
 sql("update public.v21_media_assets set deleted_at=null where id="+q(capsule.assetIds[0]));
 // Recover with A's own bearer and same metadata journal; no upload/finish.
 const a4=makeDevice(actual.tokenA,a.storage);await a4.api.sendOwnerMedia(null,offer);
 assert.deepEqual(a4.calls,['receipt']);assert.equal(a4.draft.value,'');assert.equal(a4.items.length,0);
 assert(Number.isFinite(Object.values(journal())[0].ackAt));assert.equal(reads,before);assert.equal(counts(),"1,2,1");
 const b2=makeDevice(actual.tokenB,b.storage);await b2.api.sendOwnerMedia(null,capsule);
 assert.deepEqual(b2.calls,['prepare','finish']);assert.equal(reads,before);assert.equal(counts(),"1,2,1");
 adminSql("delete from auth.sessions where id="+q(A));
 assert([401,403].includes((await read(actual.tokenA)).status));assert.equal(counts(),"1,2,1");
 console.log("ISSUER CANONICAL RECEIPT PASS: same owner read-only, original AAL2 issuer, pending/revision/deleted/foreign/revoked denial, lost B ACK, issuer journal released only after exact canonical ACK; 1 message/2 assets/1 observed insert, zero Storage byte rereads, no A finish or upload. Staging only.");
`;
s=s.slice(0,begin)+tests+s.slice(end);
writeFileSync(file,s);
writeFileSync(handler,addReceiptHandler(readFileSync(handler,"utf8")));
