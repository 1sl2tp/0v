// DRAFT-ISOLATION-01: exact runtime, isolated two-room SDK. All external requests aborted.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const admin='00000000-0000-4000-8000-000000000001';
const ids=['00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003'];
const rooms=['30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002'];
const names=['Khách mẫu A','Khách mẫu B'];
const debt='Đối chiếu công nợ · ngày mẫu\nTổng đã phát sinh: 100\nCông nợ còn lại: 20';
const notice='THÔNG BÁO GIÁ DẦU ĂN\nMua từ 30 thùng';
const msg='40000000-0000-4000-8000-000000000001';
const sdk='('+function(c){
 const {admin,ids,rooms,names,debt,msg}=c;
 window.fixture={sends:[],failNext:false,holdNext:false};
 const contacts=ids.map((id,i)=>({id,display_name:names[i],conversation_id:rooms[i],contact_group:'other',preview_text:i?'Tin mẫu B':debt,latest_at:'2026-11-27T00:00:00Z'}));
 const messages=rooms.map((room,i)=>[{id:i?'40000000-0000-4000-8000-000000000002':msg,conversation_id:room,sender_account_id:ids[i],body:i?'Tin mẫu B':debt,created_at:'2026-11-27T00:00:00Z'}]);const backend=()=>JSON.parse(localStorage.getItem('__action_fixture_backend')||'null')||{commits:{},messages};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin}}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(){return this},subscribe(){return this}}},removeChannel(){},async rpc(name,args){
  if(name==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
  if(name==='v0_admin_read'){if(args.p_kind==='session')return {data:{account_id:admin,role:'admin'}};if(args.p_kind==='directory')return {data:{account_id:admin,contacts}};if(args.p_kind==='thread'){const i=rooms.indexOf(args.p_conversation_id);if(i>=0)return {data:{account_id:admin,messages:backend().messages[i]}}}}
  if(name==='v0_admin_media')return {data:{account_id:admin,assets:[]}};
  if(name==='v0_admin_send_text'){const i=ids.indexOf(args.p_contact_id);if(i<0)throw Error('wrong recipient');window.fixture.sends.push({...args});if(window.fixture.failNext){window.fixture.failNext=false;throw Error('fixture lost response')}const state=backend();let record=state.commits[args.p_client_id];if(record&&(record.contact!==args.p_contact_id||record.body!==args.p_body))throw Error('client_id_conflict');if(!record){record={id:'50000000-0000-4000-8000-'+String(Object.keys(state.commits).length+1).padStart(12,'0'),contact:args.p_contact_id,body:args.p_body};state.commits[args.p_client_id]=record;state.messages[i].push({id:record.id,conversation_id:rooms[i],sender_account_id:admin,body:args.p_body,created_at:new Date().toISOString()});localStorage.setItem('__action_fixture_backend',JSON.stringify(state))}const id=record.id;window.fixture.commits=Object.keys(state.commits).length;if(window.fixture.holdNext){window.fixture.holdNext=false;await new Promise(resolve=>window.fixture.release=resolve);throw Error('fixture ACK lost after commit')}return {data:{account_id:admin,message_id:id,conversation_id:rooms[i]}}}
  throw Error('unexpected fixture RPC '+name);
 }})};
}.toString()+')('+JSON.stringify({admin,ids,rooms,names,debt,msg})+');';
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();
  const install=async p=>{await p.route('**/*',r=>r.abort());await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))};await install(page);
  await page.goto('https://1sl2tp.github.io/0v/?live=1');
  const draft=page.locator('#draft'),send=page.getByRole('button',{name:'Gửi tin nhắn',exact:true});
  const calls=()=>page.evaluate(()=>window.fixture.sends);
  const open=async i=>{await page.locator('#contacts').getByText(names[i],{exact:true}).click();await page.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),rooms[i]);};
  const back=async()=>{await page.getByRole('button',{name:'Về danh bạ',exact:true}).click();await page.locator('#app[data-screen="contacts"]').waitFor();};
  const submit=async()=>{await send.click();};
  const review=()=>page.getByRole('dialog',{name:'Xác nhận đúng khách hàng'});
  const paste=async value=>draft.evaluate((el,value)=>{const ev=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(ev,'clipboardData',{value:{getData:k=>k==='text/plain'?value:''}});return !el.dispatchEvent(ev)},value);
  await open(0);await draft.fill('Bản nháp riêng A');await back();await open(1);assert.equal(await draft.inputValue(),'');
  await draft.fill('Bản nháp riêng B');await back();await open(0);assert.equal(await draft.inputValue(),'Bản nháp riêng A');
  assert.equal((await calls()).length,0);
  // ContentAPI renders multiline text as separate blocks. Use the real message
  // action menu, whose copy contract preserves the original record verbatim.
  await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.fixture.copyCalls=(window.fixture.copyCalls||0)+1;window.fixture.copied=value;await new Promise(resolve=>window.fixture.releaseCopy=resolve)}}})});
  const message=page.locator('[data-live-message-id="'+msg+'"]');
  await message.press('Shift+F10');
  const menu=page.getByRole('dialog',{name:'Thao tác tin nhắn'});
  const copy=menu.getByRole('button',{name:'Sao chép',exact:true});await copy.click();await menu.getByText('Đang sao chép…',{exact:true}).waitFor();await copy.evaluate(b=>{for(let i=0;i<20;i++)b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))});assert.equal(await page.evaluate(()=>fixture.copyCalls),1);assert.equal(await copy.getAttribute('aria-busy'),'true');await page.evaluate(()=>fixture.releaseCopy());
  await menu.getByText('Đã sao chép nguyên văn.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.copied),debt);
  console.log('ACTION-ONCE-01 copy '+engine.name()+' PASS: 20 repeat events, one clipboard call, exact text');
  await menu.evaluate(d=>d.close());await menu.waitFor({state:'detached'});
  await back();await open(1);assert.equal(await draft.inputValue(),'Bản nháp riêng B');
  assert.equal(await paste(debt),true);assert.equal(await draft.inputValue(),'Bản nháp riêng B');
  await draft.fill(debt);await submit();await page.getByText(/Đã chặn gửi:/).waitFor();assert.equal((await calls()).length,0);
  await draft.fill(debt+'\n'+notice);await submit();await page.getByText(/Đã chặn gửi:/).waitFor();assert.equal((await calls()).length,0);
  await back();await open(0);await draft.fill(debt);await submit();await review().waitFor();assert.equal((await calls()).length,0);
  // Closing without confirmation cannot send.
  await review().evaluate(d=>d.close());await review().waitFor({state:'detached'});assert.equal((await calls()).length,0);assert.equal(await draft.inputValue(),debt);
  // Approval for a stale body is rejected even if a script changes the textarea.
  await submit();await review().waitFor();await draft.evaluate(el=>{el.value+=' thay đổi';el.dispatchEvent(new Event('input',{bubbles:true}))});await review().getByRole('button',{name:'Xác nhận gửi cho '+names[0],exact:true}).click();await review().waitFor({state:'detached'});assert.equal((await calls()).length,0);
  // Long unknown input: explicit review, no automatic RPC.
  await draft.fill('x'.repeat(5191));await submit();await review().waitFor();assert.equal((await calls()).length,0);await review().evaluate(d=>d.close());await review().waitFor({state:'detached'});
  // Failure/retry of a normal message uses the same key, and B's draft remains untouched.
  await draft.fill('Tin nhắn thử lại A');await page.evaluate(()=>window.fixture.failNext=true);await submit();await page.getByText(/Chưa xác nhận gửi/).waitFor();assert.equal(await draft.inputValue(),'Tin nhắn thử lại A');
  await back();await open(1);assert.equal(await draft.inputValue(),debt+'\n'+notice);await back();await open(0);assert.equal(await draft.inputValue(),'Tin nhắn thử lại A');
  await submit();await page.waitForFunction(()=>window.fixture.sends.length===2);const [first,second]=await calls();assert.equal(first.p_contact_id,ids[0]);assert.deepEqual(second,first);
  // ACTION-ONCE: real review confirmation, 20 synthetic repeat clicks (including disabled bypass), commit before ACK loss.
  await page.waitForFunction(()=>document.querySelector('#draft').value==='');
  await draft.fill(debt);
  await submit();await review().waitFor();
  await page.evaluate(()=>window.fixture.holdNext=true);
  await review().getByRole('button',{name:'Xác nhận gửi cho '+names[0],exact:true}).evaluate(b=>{for(let i=0;i<20;i++)b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))});
  await page.waitForFunction(()=>typeof window.fixture.release==='function');
  assert.equal((await calls()).length,3);assert.equal(await page.evaluate(()=>window.fixture.commits),2);
  await page.locator('#composer').evaluate(f=>{for(let i=0;i<20;i++)f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});
  assert.equal((await calls()).length,3);
  await page.evaluate(()=>window.fixture.release());
  await page.getByText(/Chưa xác nhận gửi/).waitFor();
  assert.equal(await draft.inputValue(),debt);
  await submit();await review().waitFor();await review().getByRole('button',{name:'Xác nhận gửi cho '+names[0],exact:true}).click();
  await page.waitForFunction(()=>window.fixture.sends.length===4&&document.querySelector('#draft').value==='');
  const attempts=await calls();assert.deepEqual(attempts[3],attempts[2]);assert.equal(await page.evaluate(()=>window.fixture.commits),2);
  console.log('ACTION-ONCE-01 '+engine.name()+' PASS: 20 review clicks, 20 repeated submit events, commit before ACK loss, exact-key retry; 2 canonical commits across 4 calls; 0 production calls');
  console.log('DRAFT-ISOLATION-01 '+engine.name()+' PASS: separate drafts, foreign paste/send, mixed send, cancel, stale approval, 5191-char review, same-key retry; 0 production calls');
  // E2a: the intercepted SDK backend persists across reloads and same-origin tabs, never production.
  await page.waitForFunction(()=>document.querySelector('#composer .send')?.getAttribute('aria-busy')!== 'true');
  const f5Body='Tin mẫu kiểm tra F5';
  await draft.fill(f5Body);await page.evaluate(()=>{delete window.fixture.release;window.fixture.holdNext=true});await submit();
  await page.waitForFunction(()=>typeof window.fixture.release==='function');
  const f5Attempt=(await calls()).at(-1);assert.equal(await page.evaluate(()=>fixture.commits),3);
  await page.reload();
  await page.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert,rooms[0]);
  await page.waitForFunction(key=>Object.values(JSON.parse(localStorage.getItem('0v.action.text.v1')||'{}')).some(r=>r.key===key&&r.retiredScope&&r.ackAt===null),f5Attempt.p_client_id);
   assert.equal((await calls()).length,0,'reload must never auto-send');
   assert.equal(await page.getByRole('button',{name:'Bỏ lệnh cũ',exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:'Kiểm tra lệnh trước',exact:true}).count(),0);
   await draft.fill(f5Body);await submit();await page.getByText(/Lệnh này đã được bỏ/).waitFor();
   assert.equal((await calls()).length,0,'retired payload must not replay');
   await draft.fill('Tin mới sau F5');assert(await send.isEnabled(),'new draft must be sendable');await submit();
   await page.waitForFunction(()=>window.fixture.sends.length===1&&document.querySelector('#draft').value==='');
   const newAttempt=(await calls())[0];assert.equal(newAttempt.p_contact_id,ids[0]);assert.equal(newAttempt.p_body,'Tin mới sau F5');assert.notEqual(newAttempt.p_client_id,f5Attempt.p_client_id);assert.equal(await page.evaluate(()=>fixture.commits),4);
   await page.waitForFunction(body=>[...document.querySelectorAll('[data-live-message-id]')].filter(e=>e.textContent.includes(body)).length===1,f5Body);
   console.log('ACTION-ONCE-01 F5 '+engine.name()+' PASS: retired exact key, no replay, new text sent, one old canonical bubble');
   const other=await context.newPage();try{
   await install(other);await other.goto('https://1sl2tp.github.io/0v/?live=1');
   await other.locator('#contacts').getByText(names[0],{exact:true}).click();
   await other.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert,rooms[0]);
   const tabBody='Tin mẫu hai phiên';
   await draft.fill(tabBody);await page.evaluate(()=>fixture.holdNext=true);await submit();await page.waitForFunction(()=>typeof window.fixture.release==='function');
   const tabAttempt=(await calls()).at(-1);
   await other.locator('#draft').fill(tabBody);await other.getByRole('button',{name:'Gửi tin nhắn',exact:true}).click();
   await other.getByText(/Lệnh gửi đang được xử lý ở phiên khác/).waitFor();assert.equal(await other.evaluate(()=>fixture.sends.length),0);
   await page.evaluate(()=>fixture.release());await page.getByText(/Chưa xác nhận gửi/).waitFor();
   await other.getByRole('button',{name:'Gửi tin nhắn',exact:true}).click();
   await other.waitForFunction(()=>fixture.sends.length===1&&document.querySelector('#composer .send')?.getAttribute('aria-busy')!=='true');
   assert.deepEqual(await other.evaluate(()=>fixture.sends[0]),tabAttempt);assert.equal(await other.evaluate(()=>fixture.commits),5);
   await other.waitForFunction(body=>[...document.querySelectorAll('[data-live-message-id]')].filter(e=>e.textContent.includes(body)).length===1,tabBody);
  }finally{await other.close()}
  console.log('ACTION-ONCE-01 E2a '+engine.name()+' PASS: F5 retire old key, two same-context tabs single flight + same-key retry, no automatic sends, one canonical message after ACK, 0 production calls');
 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
