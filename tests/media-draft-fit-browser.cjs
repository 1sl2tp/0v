// MEDIA-DRAFT-FIT-01: exact release HTML, only new large-image ingress and image-only retry.
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto'),{deflateSync}=require('node:zlib');
function largePng(w,h){const crc=b=>{let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0};const chunk=(name,data)=>{const n=Buffer.alloc(4),check=Buffer.alloc(4),body=Buffer.concat([Buffer.from(name),data]);n.writeUInt32BE(data.length);check.writeUInt32BE(crc(body));return Buffer.concat([n,body,check])};const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=0;const raw=Buffer.alloc((w+1)*h,100);for(let i=0;i<h;i++)raw[i*(w+1)]=0;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])}

const html=fs.readFileSync('index.html','utf8');
const origin='https://1sl2tp.github.io/0v/',admin='00000000-0000-4000-8000-000000000001',contact='00000000-0000-4000-8000-000000000002',room='30000000-0000-4000-8000-000000000001',seed='40000000-0000-4000-8000-000000000001',message='50000000-0000-4000-8000-000000000001';
const name='Khách media mẫu',caption='';
const sdk='('+function(c){
 const {admin,room}=c;const callbacks=[];
 window.fixtureWake=()=>{callbacks.forEach(cb=>cb({eventType:'INSERT',new:{conversation_id:room}}));return callbacks.length};
 window.supabase={createClient:()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{user:{id:admin},access_token:'fixture-only'}}}},mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:'aal2',nextLevel:'aal2'}}},async listFactors(){return {data:{totp:[{id:'fixture',status:'verified'}]}}}}},channel(){return {on(type,filter,cb){if(type==='postgres_changes'&&filter.table==='v21_messages')callbacks.push(cb);return this},subscribe(){return this}}},removeChannel(){callbacks.length=0},rpc:(n,a)=>window.__fixtureRPC(n,a),storage:{from(bucket){if(bucket!=='v21-media')throw Error('bucket');return {async info(key){return window.__fixtureInfo(key)},async download(key){try{const bytes=await window.__fixtureDownload(key);return {data:new Blob([new Uint8Array(bytes)],{type:key==='fixture/report.csv'?'text/csv':'image/png'})}}catch{return {error:{message:'fixture download failed'}}}}}}}})};
 const original=window.fetch.bind(window);window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  const owner=u.pathname.match(/^\/functions\/v1\/v21-media-owner-e6\/(prepare|finish)$/),upload=u.pathname.match(/^\/storage\/v1\/object\/v21-media\/(.+)$/);
  if(!owner&&!upload)return original(input,init);
  if(init?.headers?.Authorization!=='Bearer fixture-only'||init.method!=='POST')throw Error('fixture auth');
  const r=owner?await window.__fixtureMedia(owner[1],JSON.parse(init.body)):await window.__fixtureMedia('upload',{path:decodeURIComponent(upload[1]),bytes:Array.from(new Uint8Array(await init.body.arrayBuffer())),upsert:init.headers['x-upsert']});
  return new Response(JSON.stringify(r.payload),{status:r.status,headers:{'Content-Type':'application/json'}});
 };
}.toString()+')('+JSON.stringify({admin,room})+');';
function authority({withFile=false}={}){
 const state={ticket:null,stored:new Map(),ack:null,commits:0,calls:[],downloads:0,threadReads:0,fileAttempts:0,fileHold:null,loseFinish:true};
 const reply=(status,payload)=>({status,payload});
 const rpc=async(n,a)=>{
  if(n==='platform_account_context')return {data:{allowed:true,account_class:'admin',account_id:admin}};
  if(n==='v0_admin_read'){
   if(a.p_kind==='session')return {data:{account_id:admin,role:'admin'}};
   if(a.p_kind==='directory')return {data:{account_id:admin,contacts:[{id:contact,display_name:name,conversation_id:room,contact_group:'other',preview_text:state.ack?caption:'Tin mẫu',latest_at:state.ack?.message.created_at||'2026-11-27T00:00:00Z'}]}};
   if(a.p_kind==='thread'&&a.p_conversation_id===room){state.threadReads++;return {data:{account_id:admin,messages:[{id:seed,conversation_id:room,sender_account_id:contact,body:'Tin mẫu',created_at:'2026-11-27T00:00:00Z'},...(state.ack?[state.ack.message]:[])]}};}
  }
  if(n==='v0_admin_media'&&a.p_conversation_id===room)return {data:{account_id:admin,assets:[...(state.ack?.media||[]),...(withFile?[{id:'60000000-0000-4000-8000-000000000001',message_id:seed,conversation_id:room,owner_account_id:contact,kind:'file',mime_type:'text/csv',file_name:'report.csv',storage_key:'fixture/report.csv',sort_index:0,deleted_at:null}]:[])]}};
  if(n==='v0_admin_media_revisions'&&a.p_conversation_id===room)return {data:{account_id:admin,room,revisions:a.p_keys.filter(k=>state.stored.has(k)).map(path=>({path,etag:'fixture-'+path,version:''}))}};
  if(n==='v0_admin_send_text')throw Error('unexpected text writer');
  return {error:{code:'PGRST202',message:'fixture unsupported'}};
 };
 const media=async(action,p)=>{
  state.calls.push(action);
  if(action==='prepare'){
   assert.equal(p.room,room);assert.equal(p.body,caption);assert.equal(p.images.length,3);
   if(state.ticket)assert.deepEqual(p,state.ticket);else state.ticket=structuredClone(p);
   return reply(200,{ok:true,state:state.ack?'committed':'pending',paths:p.images.map(x=>admin+'/'+room+'/'+x.id)});
  }
  if(action==='upload'){
   assert.equal(p.upsert,'false');const item=state.ticket.images.find(x=>p.path===admin+'/'+room+'/'+x.id);assert(item);
   const bytes=Buffer.from(p.bytes);assert.equal(bytes.length,item.size);assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
   if(state.stored.has(p.path))return reply(409,{error:'Duplicate'});state.stored.set(p.path,bytes);return reply(200,{});
  }
  assert.equal(action,'finish');assert.equal(p.room,room);assert.equal(p.client_id,state.ticket.client_id);
  for(const x of state.ticket.images)assert(state.stored.has(admin+'/'+room+'/'+x.id));
  if(!state.ack){state.commits++;state.ack={message:{id:message,conversation_id:room,sender_account_id:admin,client_id:p.client_id,body:caption,created_at:new Date().toISOString(),deleted_at:null},media:state.ticket.images.map((x,i)=>({id:x.id,message_id:message,conversation_id:room,owner_account_id:admin,storage_key:admin+'/'+room+'/'+x.id,kind:'image',content_hash:x.sha256,size_bytes:x.size,mime_type:x.mime,width_px:x.width,height_px:x.height,sort_index:i,deleted_at:null}))}}
  if(state.loseFinish){state.loseFinish=false;return reply(503,{ok:false})}
  return reply(200,{ok:true,ack:state.ack});
 };
 const download=async key=>{if(withFile&&key==='fixture/report.csv'){const n=++state.fileAttempts;if(state.fileHold)await state.fileHold;if(n===1)throw Error('fixture retry');return [...Buffer.from('name,qty')]}assert(state.stored.has(key));state.downloads++;return [...state.stored.get(key)]};
 return {state,rpc,media,download};
}
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch({headless:true});const server=authority();
 try{
  const install=async (p,active=server,metrics=null)=>{
   await p.exposeFunction('__fixtureRPC',async(n,a)=>{if(metrics){if(n==='v0_admin_read'&&a.p_kind==='thread')metrics.thread++;if(n==='v0_admin_read'&&a.p_kind==='directory')metrics.directory++;if(n==='v0_admin_media_revisions')metrics.revisions++}return active.rpc(n,a)});
   await p.exposeFunction('__fixtureMedia',active.media);
   await p.exposeFunction('__fixtureInfo',key=>{if(metrics)metrics.info++;return active.state.stored.has(key)?{data:{metadata:{eTag:'fixture-'+key}}}:{error:{statusCode:'404'}}});
   await p.exposeFunction('__fixtureDownload',async key=>{const bytes=await active.download(key);if(metrics&&key!=='fixture/report.csv'){metrics.downloads++;metrics.bytes+=bytes.length}return bytes});
   if(metrics)await p.exposeFunction('__fixtureMetrics',()=>({...metrics}));
   await p.route('**/*',r=>['blob:','data:'].includes(new URL(r.request().url()).protocol)?r.continue():r.abort());
   await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.min.js',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
   await p.route(/^https:\/\/1sl2tp\.github\.io\/0v\/(?:\?.*)?$/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  };
  const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();await install(p);
  const ready=async page=>{await page.waitForFunction(room=>document.querySelector('#app')?.dataset.screen==='chat'&&document.querySelector('#messages')?.dataset.liveRoom===room&&!document.querySelector('#composer')?.inert&&!!document.querySelector('#messages [data-live-message-id]'),room)};
  const open=async page=>{await page.locator('#contacts').getByText(name,{exact:true}).click();await ready(page)};
  const canonical=async page=>{await page.waitForFunction(id=>{const n=document.querySelectorAll('[data-live-message-id="'+id+'"]');return n.length===1&&n[0].querySelectorAll('[data-image-state=ready] img').length===3&&[...n[0].querySelectorAll('[data-image-state=ready] img')].every(x=>x.complete&&x.naturalWidth>0)},message);assert.equal(await page.locator('[data-live-pending=true]').count(),0)};
  await p.goto(origin+'?live=1');await open(p);
  const imgs=await p.evaluate(async()=>{
   const output=[];
   for(const [width,height,type,color] of [[3024,4032,'image/jpeg','#224466'],[2400,3200,'image/png','#bb5533'],[16,24,'image/png','#335577']]){
    const c=document.createElement('canvas');c.width=width;c.height=height;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,width,height);x.fillStyle='#fff';x.fillRect(0,0,width/3,height/3);
    output.push({width,height,type,base64:c.toDataURL(type,.95).split(',')[1]});c.width=0;c.height=0;
   }
   return output;
  });
  imgs[1]={width:8000,height:6000,type:'image/png',base64:largePng(8000,6000).toString('base64')};
  const files=imgs.map((x,i)=>({name:'fixture-'+i+(x.type==='image/jpeg'?'.jpg':'.png'),mimeType:x.type,buffer:Buffer.from(x.base64,'base64')}));
  assert(imgs[0].width*imgs[0].height>4000000&&imgs[1].width*imgs[1].height>4000000);
  const choose=async()=>{const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#mediaBtn').click()]);await picker.setFiles(files);await p.waitForFunction(()=>document.querySelectorAll('[data-draft-media] .draft-media-item').length===3&&document.querySelector('#composer').dataset.mediaPending==='false')};
  const send=p.getByRole('button',{name:'Gửi tin nhắn',exact:true}),draft=p.locator('#draft');
  await choose();assert.equal(await draft.inputValue(),'');assert(await send.isEnabled(),'image-only send must be enabled');
  await choose();assert.equal(await p.locator('[data-draft-media] .draft-media-item').count(),3,'original input fingerprint dedup');
  assert.equal(server.state.calls.length,0,'no network on selecting/normalizing');
  await send.click();await p.getByText(/Chưa xác nhận gửi ảnh/).waitFor();assert.equal(server.state.commits,1);
  assert.deepEqual(server.state.calls,['prepare','upload','upload','upload','finish']);const ticket=structuredClone(server.state.ticket);
  assert.equal(ticket.body,'');assert.equal(ticket.images.length,3);
  for(let i=0;i<3;i++){
   const x=ticket.images[i],b=server.state.stored.get(admin+'/'+room+'/'+x.id);assert(b);
   assert.equal(x.mime,imgs[i].type);assert(x.width<=4096&&x.height<=4096&&x.width*x.height<=4000000&&x.size<=15728640);
   assert(Math.abs(x.width/x.height-imgs[i].width/imgs[i].height)<.002);
   const actual=await p.evaluate(async ({base64,type})=>{const img=new Image();img.src='data:'+type+';base64,'+base64;await img.decode();return [img.naturalWidth,img.naturalHeight]},{base64:b.toString('base64'),type:x.mime});
   assert.deepEqual(actual,[x.width,x.height]);assert.equal(createHash('sha256').update(b).digest('hex'),x.sha256);
   if(i<2)assert(x.width<imgs[i].width&&x.height<imgs[i].height);else assert.deepEqual(b,files[i].buffer,'valid small PNG must be byte-identical');
  }
  // Actual settled chat open after F5 automatically retires the old orphan, without writer.
  await p.reload();await ready(p);
  await p.waitForFunction(key=>Object.values(JSON.parse(localStorage.getItem('0v.action.text.v1')||'{}')).some(r=>r.key===key&&r.retiredScope&&r.ackAt===null),ticket.client_id);
  assert.equal(await p.getByText('Bỏ lệnh cũ',{exact:true}).count(),0);assert.equal(await p.getByText('Kiểm tra lệnh trước',{exact:true}).count(),0);
  assert.deepEqual(server.state.ticket,ticket);assert.deepEqual(server.state.calls,['prepare','upload','upload','upload','finish']);assert.equal(server.state.commits,1);
  await draft.fill('Tin mới sau khi bỏ lệnh cũ');assert(await send.isEnabled());assert.equal(server.state.calls.length,5);
  await canonical(p);
  console.log('MEDIA-DRAFT-FIT-01 '+engine.name()+' PASS: native picker 12MP JPEG + 48MP PNG + byte-identical small PNG; image-only enabled, local dedup, exact bytes/hash/dimensions, lost ACK F5 auto-retirement, no writer and new text enabled, one commit, no production calls. '+JSON.stringify(ticket.images.map(({mime,width,height,size})=>({mime,width,height,size}))));
 }finally{await browser.close()}
}})().catch(e=>{console.error(e);process.exitCode=1});
