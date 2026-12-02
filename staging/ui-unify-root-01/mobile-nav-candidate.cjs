'use strict';
// UI-UNIFY-ROOT-01 E2a / v13.312 exploration, based on v13.311 caa88ffc.
// ChatGPT-inspired directory-only navigation. Staging source transform; never publishes or writes index/bill/snapshot.
// Run node staging/ui-unify-root-01/mobile-nav-candidate.cjs for guarded source/syntax checks.
// Run with --out /tmp/0v-mobile-nav-preview.html to generate a disposable preview; serve in isolated fixture only.
// Existing Top remains as fallback. No pinning, no new writer, no account storage, no SQL, no KB4/composer changes.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const edits=[
  [
    "/* MOBILE-GLASS-05: shared mobile Surface material",
    "\n/* UI-UNIFY-ROOT-01 E2a: mobile directory navigation candidate. One Layout grid owns footer geometry; no fixed overlay or keyboard/composer change. */\n[data-mobile-nav-preview]{display:none}\n@media(max-width:767px){\n #app[data-mobile-nav-candidate=\"true\"][data-live-chat=true][data-screen=contacts]:not([data-keyboard=true])>.directory:not([data-search-open=true]){grid-template-rows:auto auto minmax(0,1fr) auto}\n #app[data-mobile-nav-candidate=\"true\"][data-live-chat=true][data-screen=contacts]:not([data-keyboard=true])>.directory:not([data-search-open=true])>.dir-bottom{position:relative;grid-column:1/3;grid-row:4;width:auto;height:auto;min-width:0;overflow:visible;clip-path:none;pointer-events:auto;padding:var(--gap-xs) max(var(--gap-md),var(--safe-visible-right,0px)) max(var(--gap-xs),var(--safe-visible-bottom,0px),env(safe-area-inset-bottom,0px)) max(var(--gap-md),var(--safe-visible-left,0px));border:0;background:var(--paper)}\n #app[data-mobile-nav-candidate=\"true\"]>.directory>.dir-bottom>[data-live-directory-status]{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0}\n #app[data-mobile-nav-candidate=\"true\"][data-live-chat=true][data-screen=contacts]:not([data-keyboard=true])>.directory:not([data-search-open=true])>.dir-bottom>[data-mobile-nav-preview]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--gap-xs);padding:var(--gap-xs);border:1px solid var(--surface-edge);border-radius:var(--geo-radius-lg);background:var(--paper)}\n #app[data-mobile-nav-candidate=\"true\"] [data-mobile-nav-preview]>button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--gap-xs);min-width:0;min-height:var(--touch);height:auto;padding:var(--gap-xs);border:0;border-radius:var(--control-radius);background:transparent;color:var(--ink);box-shadow:none}\n #app[data-mobile-nav-candidate=\"true\"] [data-mobile-nav-preview]>button[aria-current=page]{background:var(--surface-selected)}\n #app[data-mobile-nav-candidate=\"true\"] [data-mobile-nav-preview]>button:active{background:var(--surface-pressed)}\n #app[data-mobile-nav-candidate=\"true\"] [data-mobile-nav-preview]>button:focus-visible{outline:2px solid var(--control-focus);outline-offset:-2px}\n #app[data-mobile-nav-candidate=\"true\"] [data-mobile-nav-preview]>button>span{white-space:nowrap}\n}\n\n/* MOBILE-GLASS-05: shared mobile Surface material"
  ],
  [
    " directoryMenu(root){\n  const trigger=root.querySelector('#directoryMenuButton'),",
    " directoryMenu(root,source=null){\n  const trigger=source||root.querySelector('#directoryMenuButton'),"
  ],
  [
    "$live('.dir-bottom').replaceChildren(count,accountActions);",
    "$live('.dir-bottom').replaceChildren(count,accountActions);\n // Staging preview only: same navigation and Popup owner, no new network action or persistent state.\n if(!standaloneBills){\n  root.dataset.mobileNavCandidate='true';\n  const tab=(label,icon,run)=>{const b=Button.create({kind:'text',icon,label,onClick:run});b.append(Typography.create({role:'caption',text:label}));b.dataset.releaseReadonly='true';return b};\n  const home=tab('Danh bạ','chat',()=>root.querySelector('.directory [data-filter=\"Tất cả\"]')?.click());\n  home.setAttribute('aria-current','page');\n  const work=tab('Công việc','work',()=>navigateLive('crm'));\n  const more=tab('Tiện ích','directory',()=>Main.directoryMenu(root,more));\n  more.setAttribute('aria-haspopup','dialog');more.setAttribute('aria-expanded','false');\n  const nav=Layout.create({kind:'grid',columns:3,gap:'xs',children:[home,work,more]});\n  nav.dataset.mobileNavPreview='true';nav.setAttribute('role','navigation');nav.setAttribute('aria-label','Điều hướng nhanh');$live('.dir-bottom').append(nav);\n }\n"
  ]
];
function transform(html){
 for(const [anchor,replacement] of edits){assert.equal(html.split(anchor).length,2,'unique source anchor: '+anchor);html=html.replace(anchor,replacement)}
 return html;
}
function verify(html){
 let scripts=0;
 for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
  if(/\bsrc\s*=|\btype\s*=/.test(m[1]))continue;
  new vm.Script(m[2],{filename:'preview-script-'+(++scripts)+'.js'});
 }
 assert(scripts>0,'no classic scripts parsed');
 assert.equal((html.match(/nav\.dataset\.mobileNavPreview/g)||[]).length,1);
 return scripts;
}
if(require.main===module){
 const source=fs.readFileSync(path.resolve(__dirname,'../../index.html'),'utf8');
 const html=transform(source),scripts=verify(html);
 const args=process.argv.slice(2);
 if(args.length){assert.equal(args.length,2);assert.equal(args[0],'--out');const target=path.resolve(args[1]);assert.equal(path.extname(target),'.html');assert(!/^(?:index|bill|release-v[\d.]+)\.html$/i.test(path.basename(target)),'production entry forbidden');fs.writeFileSync(target,html,{flag:'wx'});}
 console.log('Candidate anchors and classic script syntax verified: '+scripts+' scripts. Browser/UI acceptance NOT RUN.');
}
module.exports={transform,verify};
