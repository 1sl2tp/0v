'use strict';
// UI-SURFACE-02 research-only. Invoke via existing synthetic browser fixture page.evaluate.
// No DOM writes, text, customer IDs, network, new runtime owner, or performance acceptance.
function collectSurface({state, maxPerRole=8}={}){
 const catalog={
  directory:{canvas:['#app>.directory'],top:['#app>.directory>.panel-head','.directory-primary-filters','.directory-group-toggle'],control:['#app>.directory>.panel-head button','.directory-primary-filters>button'],row:['#contacts [data-layout-profile=contact-row]'],avatar:['#contacts [data-ui-slot~="avatar"]'],name:['#contacts [data-ui-slot~="name"]'],time:['#contacts [data-ui-slot~="time"]']},
  search:{canvas:['#app>.directory'],search:['#app>.directory input[type=search]','#app>.directory input[data-input-parent]']},
  chat:{canvas:['#app>[data-ui-slot~="conversation"]'],top:['.conversation>.panel-head'],control:['.conversation>.panel-head>button'],thread:['#messages'],bubble:['#messages [data-ui-slot~="bubble"]'],media:['#messages [data-live-fixed-image=true]'],jump:['#jumpBottom']},
  composer:{frame:['.composer-frame'],composer:['#composer','.composer[data-input-parent=chat]'],input:['#composer textarea','.composer textarea'],control:['#composer button','.composer button']},
  popup:{dialog:['dialog[open][data-popup-parent]'],control:['dialog[open][data-popup-parent] button'],input:['dialog[open][data-popup-parent] input','dialog[open][data-popup-parent] textarea']},
  crm:{card:['.work-card','.business-card','[data-surface-owner=Surface]'],control:['.work-card button','.business-card button'],table:['.work-card table','.business-card .business-row']},
  bill:{pair:['.bill-pair'],card:['.bill-pair .business-card'],field:['.bill-pair .business-row'],control:['.bill-actions button']}
 };
 if(!Object.hasOwn(catalog,state))throw Error('Unknown fixture state');
 const round=x=>Math.round(x*100)/100;
 const visible=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return !!e.getClientRects().length&&r.width>0&&r.height>0&&s.visibility==='visible'&&s.display!=='none'&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight;};
 const rgb=v=>{const m=String(v).match(/^rgba?\(([^)]+)\)$/);if(!m)return null;const a=m[1].trim().replace(/\s*\/\s*/g,' ').split(/[,\s]+/).map(Number);return (a.length===3||a.length===4)&&a.every(Number.isFinite)&&a.slice(0,3).every(x=>x>=0&&x<=255)&&(a.length===3||a[3]===1)?a.slice(0,3):null;};
 const lum=a=>a.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((n,x,i)=>n+x*[.2126,.7152,.0722][i],0);
 const sample=(e,pseudo=null)=>{const s=getComputedStyle(e,pseudo),r=e.getBoundingClientRect(),a=rgb(s.color),b=rgb(s.backgroundColor),contrast=a&&b&&s.backgroundImage==='none'?(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05):null;
 return {rect:[r.x,r.y,r.width,r.height].map(round),material:s.backgroundColor,image:s.backgroundImage,edge:{width:s.borderWidth,color:s.borderColor,style:s.borderStyle},radius:s.borderRadius,padding:s.padding,gap:[s.rowGap,s.columnGap],shadow:s.boxShadow,filter:s.filter,backdrop:s.backdropFilter||s.webkitBackdropFilter||'none',type:{size:s.fontSize,line:s.lineHeight,weight:s.fontWeight,color:s.color},outline:{width:s.outlineWidth,style:s.outlineStyle},contrast:contrast===null?null:round(contrast),contrastLimit:'direct opaque background only; not composited or gradient'};};
 const roles={},coverage=[],missing=[];
 const cap=Math.min(16,Math.max(1,Number.isFinite(maxPerRole)?Math.floor(maxPerRole):8));
 for(const [role,selectors] of Object.entries(catalog[state])){const nodes=[...new Set(selectors.flatMap(q=>Array.from(document.querySelectorAll(q))))].filter(visible);if(!nodes.length){missing.push(role);continue}coverage.push(role);const samples=nodes.slice(0,cap).map(e=>sample(e));const record={visibleCount:nodes.length,samples};if(role==='row'){const rows=samples.map(x=>x.rect).sort((a,b)=>a[1]-b[1]);record.pitch=rows.slice(1).map((r,i)=>round(r[1]-rows[i][1]));record.verticalGaps=rows.slice(1).map((r,i)=>round(r[1]-rows[i][1]-rows[i][3]));}if(role==='jump')record.face=sample(nodes[0],'::before');if(role==='dialog')record.backdrop=sample(nodes[0],'::backdrop');roles[role]=record;}
 return {schema:1,state,viewport:[innerWidth,innerHeight],coverage,missing,roles,limits:'visible samples only; missing is PENDING; pseudo rect is host rect; no native paint or acceptance claim'};
}
module.exports={collectSurface};
