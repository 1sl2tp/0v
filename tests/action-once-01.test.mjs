import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
const html=fs.readFileSync('index.html','utf8');
const slice=(a,b)=>{const x=html.indexOf(a),y=html.indexOf(b,x);assert(x>=0&&y>x);return html.slice(x,y)};
const ActionController=new Function(slice('const ActionController=(()=>{','const MediaController={')+';return ActionController')();
test('20 admissions, independent owner/key, stale release',()=>{
 const a={},b={},first=ActionController.claim(a,'send');
 assert(first);assert.equal(Array.from({length:20},()=>ActionController.claim(a,'send')).filter(Boolean).length,0);
 const share=ActionController.claim(a,'share'),other=ActionController.claim(b,'send');assert(share&&other);
 assert(ActionController.release(first));const next=ActionController.claim(a,'send');assert(next);assert.equal(ActionController.release(first),false);assert(ActionController.busy(a,'send'));assert(ActionController.release(next));assert(ActionController.release(share));assert(ActionController.release(other));
});
test('actual DraftMedia ingestion: same bytes same room, separate room, new draft, same name different bytes',async()=>{
 const M={draftKind:f=>f.size?'file':null,normalizeMime:s=>s};
 const D=new Function('MediaController','crypto','URL',slice('const DraftMedia=(()=>{','function renderDraftMedia()')+';return DraftMedia')(M,webcrypto,{revokeObjectURL(){}});
 const f=s=>new Blob([s],{type:'text/plain'});const opts={allowFiles:true,valid:()=>true,onState:()=>{}};
 let r=await D.ingest('a',Array.from({length:20},()=>f('x')),opts);assert.equal(r.accepted,1);assert.equal(r.duplicate,19);
 r=await D.ingest('a',[f('x'),f('y')],opts);assert.equal(r.accepted,1);assert.equal(r.duplicate,1);assert.equal(D.list('a').length,2);
 r=await D.ingest('b',[f('x')],opts);assert.equal(r.accepted,1);D.remove('a',D.list('a')[0].key);r=await D.ingest('a',[f('x')],opts);assert.equal(r.accepted,1);
});
test('financial text and caption explicit confirmation gates and share admission wired',()=>{
 assert.equal((html.match(/text:'Xác nhận gửi cho '\+contact.name,once:true/g)||[]).length,2);
 assert(html.includes("ActionController.claim(d,'commit')"));
 assert(html.includes("ActionController.claim(share,'native-share')"));
 assert(html.includes("share.disabled=!canShare||ActionController.busy(share,'native-share')"));
});
