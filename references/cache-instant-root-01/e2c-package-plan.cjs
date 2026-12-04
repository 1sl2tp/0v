'use strict';
// E2c isolated design model, not loaded by index.html, not authoritative runtime or authorization.
function planPackage(records,next,now,limits={bytes:32*1024*1024,count:256,packageBytes:2*1024*1024,rooms:12}){
  // Metadata-only design model. Inputs are already authenticated by the future owner.
  const valid=r=>r&&typeof r.id==="string"&&r.id.length>0&&Number.isSafeInteger(r.size)&&r.size>0&&Number.isFinite(r.at)&&Number.isFinite(r.expires);
  const distinct=a=>new Set(a.map(x=>x.id)).size===a.length;
  if(!Array.isArray(records)||!Array.isArray(next)||!records.every(valid)||!next.every(valid)||!distinct(records)||!distinct(next))return null;
  if(next.filter(r=>r.kind==="manifest").length!==1||next.some(r=>!["manifest","room"].includes(r.kind)||r.expires<=now)||next.filter(r=>r.kind==="room").length>limits.rooms)return null;
  const groupBytes=next.reduce((n,r)=>n+r.size,0),legacy=records.filter(r=>r.kind==="legacy"&&r.expires>now);
  if(groupBytes+legacy.reduce((n,r)=>n+r.size,0)>limits.packageBytes)return null;
  if(records.some(r=>!["legacy","manifest","room","image"].includes(r.kind)))return null;
  const oldGroup=records.filter(r=>r.kind==="manifest"||r.kind==="room");
  if(next.some(r=>records.some(x=>x.id===r.id&&!oldGroup.includes(x))))return null;
  const keep=records.filter(r=>r.expires>now&&!oldGroup.includes(r));
  const remove=new Set(records.filter(r=>!keep.includes(r)).map(r=>r.id));
  const images=keep.filter(r=>r.kind==="image").sort((a,b)=>a.at-b.at||(a.id<b.id?-1:a.id>b.id?1:0));
  let bytes=keep.reduce((n,r)=>n+r.size,0)+groupBytes,count=keep.length+next.length;
  while((bytes>limits.bytes||count>limits.count)&&images.length){const x=images.shift();remove.add(x.id);bytes-=x.size;count--}
  if(bytes>limits.bytes||count>limits.count)return null;
  // Transaction must delete then put, and publish success only on transaction complete.
  return {remove:[...remove],put:next.map(r=>r.id),bytes,count};
}
function runModelTests(){
 const check=(p,msg)=>{if(!p)throw Error(msg)};
 const now=100, lim={bytes:100,count:5,packageBytes:50,rooms:2},r=(id,kind,size,at=1,expires=200)=>({id,kind,size,at,expires});
 const old=[r("legacy","legacy",10),r("m","manifest",5),r("a","room",10),r("i1","image",40,1),r("i2","image",30,2)];
 const next=[r("m","manifest",5),r("a","room",10),r("b","room",10)];
 const before=JSON.stringify(old);const p=planPackage(old,next,now,lim);
 check(p&&p.bytes===65&&p.count===5&&p.remove.includes("i1")&&!p.remove.includes("i2")&&!p.remove.includes("legacy"),"bounded group + LRU");
 check(JSON.stringify(old)===before,"pure planning");
 check(planPackage(old,[r("m","manifest",41)],now,lim)===null,"preserve legacy under package cap");
 check(planPackage(old,[r("m","manifest",5),r("a","room",2),r("b","room",2),r("c","room",2)],now,lim)===null,"room cap");
 check(planPackage(old,[r("m","manifest",5),r("legacy","room",10)],now,lim)===null,"legacy collision");
 check(planPackage(old,[r("m","manifest",5),r("m","room",1)],now,lim)===null,"duplicate id");
 check(planPackage(old,[r("m","manifest",5),r("a","room",1,1,100)],now,lim)===null,"expired candidate");
 check(planPackage([...old,r("broken","image",NaN)],next,now,lim)===null,"malformed metadata fail closed");
 check(planPackage([r("legacy","legacy",40)],next,now,lim)===null,"no eviction of rollback fallback to fit package");
 check(planPackage(old,next,now,{...lim,count:3})===null,"no partial commit on count pressure");
 return 10;
}
console.log('E2c metadata planning model',runModelTests(),'checks PASS');
