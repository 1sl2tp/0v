// SPDX-License-Identifier: GPL-3.0-only
// Independent fixture contract, not yet wired to Telegram's manager interfaces.
export function createFixtureAdapter(){
  let epoch=0, seq=0, session=null; const messages=new Map(), receipts=new Map(), drafts=new Map(), cache=new Map(), listeners=new Set();
  const rooms=[{id:"demo-room-a",name:"Cửa hàng mẫu A"},{id:"demo-room-b",name:"Cửa hàng mẫu B"}];
  const check=(token,room)=>{if(!session||token!==session.token)throw Error("SESSION_REVOKED");if(room!==undefined&&!rooms.some(r=>r.id===room))throw Error("ROOM_DENIED");};
  const key=(room,id)=>JSON.stringify([session.account,room,id]);
  const reset=()=>{messages.clear();receipts.clear();drafts.clear();cache.clear();listeners.clear();};
  const clone=x=>JSON.parse(JSON.stringify(x));
  return {
    login(account){if(!["demo-a","demo-b"].includes(account))throw Error("FIXTURE_ONLY");reset();session={account,token:++epoch};return clone(session);},
    revoke(){reset();session=null;++epoch;},
    directory(token){check(token);return clone(rooms);},
    history(token,room){check(token,room);return clone(messages.get(room)||[]);},
    draft(token,room,value){check(token,room);if(value!==undefined)drafts.set(key(room,"draft"),String(value));return drafts.get(key(room,"draft"))||"";},
    subscribe(token,fn){check(token);listeners.add(fn);return ()=>listeners.delete(fn);},
    send(token,room,{clientId,text}){check(token,room);if(typeof clientId!=="string"||!clientId||typeof text!=="string"||!text.trim())throw Error("INVALID");const k=key(room,clientId);const old=receipts.get(k);if(old){if(old.text!==text)throw Error("IDEMPOTENCY_CONFLICT");return clone(old);}const m={id:"demo-message-"+(++seq),clientId,room,text,status:"ack"};messages.set(room,[...(messages.get(room)||[]),m]);receipts.set(k,m);for(const fn of [...listeners]){try{fn(clone(m));}catch{}}return clone(m);},
    putMedia(token,room,assetId,bytes){check(token,room);if(!(bytes instanceof Uint8Array)||bytes.length>1024)throw Error("FIXTURE_MEDIA_LIMIT");cache.set(key(room,assetId),bytes.slice());},
    getMedia(token,room,assetId){check(token,room);return cache.get(key(room,assetId))?.slice()||null;}
  };
}
function runTests(){
 const a=createFixtureAdapter(), ok=[];const test=(name,f)=>{if(!f())throw Error(name);ok.push(name);};const rejects=f=>{try{f();return false}catch{return true;}};
 let t=a.login("demo-a").token, r="demo-room-a", b="demo-room-b", events=0;
 test("fixture auth only",()=>rejects(()=>a.login("production")));
 test("directory",()=>a.directory(t).length===2);
 test("room denial",()=>rejects(()=>a.history(t,"real-room")));
 a.draft(t,r,"A");test("draft isolation",()=>a.draft(t,b)===""&&a.draft(t,r)==="A");
 const unsub=a.subscribe(t,()=>events++);
 const cmd={clientId:"one",text:"Tin mẫu"};const m=a.send(t,r,cmd);
 test("20 repeats one ACK",()=>Array.from({length:20},()=>a.send(t,r,cmd)).every(x=>x.id===m.id)&&a.history(t,r).length===1&&events===1);
 test("same id different content blocked",()=>rejects(()=>a.send(t,r,{...cmd,text:"khác"})));
 test("room-scoped history",()=>a.history(t,b).length===0);
 a.putMedia(t,r,"asset",new Uint8Array([1,2]));const bytes=a.getMedia(t,r,"asset");bytes[0]=9;
 test("media copy and room isolation",()=>a.getMedia(t,r,"asset")[0]===1&&a.getMedia(t,b,"asset")===null);
 unsub();a.send(t,r,{clientId:"two",text:"Tin khác"});test("unsubscribe",()=>events===1);
 const old=t;t=a.login("demo-b").token;
 test("account switch fences old session",()=>rejects(()=>a.history(old,r))&&a.history(t,r).length===0&&a.getMedia(t,r,"asset")===null&&a.draft(t,r)==="");
 a.revoke();test("revoke blocks operations",()=>rejects(()=>a.send(t,r,cmd)));
 return ok;
}
console.log(JSON.stringify({passed:runTests()},null,2));
