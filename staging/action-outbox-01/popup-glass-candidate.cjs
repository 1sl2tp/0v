// Staging-only parent optimization, exact release HTML and existing GLASS thresholds.
const fs=require('node:fs'),assert=require('node:assert/strict');
let html=fs.readFileSync('index.html','utf8');
const once=(a,b)=>{assert.equal(html.split(a).length,2,'source anchor '+a);html=html.replace(a,()=>b)};
// Native dialog remains focus/modal owner. Set its viewport while detached,
// so showModal performs only one attached layout; viewport events maintain geometry.
once('document.body.append(d);this.layout(true);d.showModal();this.layout();','this.layout(true);document.body.append(d);d.showModal();');
// Keep the same gradient, border, shadow controls and geometry. Limit paint invalidation
// to the dialog rather than the full live chat; native backdrop remains unchanged.
once('/* MOBILE-MESSAGE-ACTIONS-01: no change to text selection, touch-action, scroll or message geometry. */',
'@media(max-width:767px){html[data-floating="1"] dialog[data-popup-parent][data-popup-kind="standard"][data-glass=g2]{contain:paint;isolation:isolate;background-color:var(--paper)}}\n/* MOBILE-MESSAGE-ACTIONS-01: no change to text selection, touch-action, scroll or message geometry. */');
fs.writeFileSync('index.html',html);
console.log('GLASS-05 E3 staging parent optimization; original audit and thresholds unchanged');
