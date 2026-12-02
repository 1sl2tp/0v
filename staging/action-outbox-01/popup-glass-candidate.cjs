// Staging-only parent optimization, exact release HTML and existing GLASS thresholds.
const fs=require('node:fs'),assert=require('node:assert/strict');
let html=fs.readFileSync('index.html','utf8');
const once=(a,b)=>{if(html.includes(b)){assert.equal(html.split(b).length,2,'duplicate applied anchor '+a);return}assert.equal(html.split(a).length,2,'source anchor '+a);html=html.replace(a,()=>b)};
// Native dialog remains focus/modal owner. Set its viewport while detached,
// so showModal performs only one attached layout; viewport events maintain geometry.
once('document.body.append(d);this.layout(true);d.showModal();this.layout();','this.layout(true);document.body.append(d);d.showModal();');
// E3d trace: open and close frames fail even solid/no-shadow; keep exact gradient.
// Test native backdrop as an isolated compositing layer with equivalent black 35% dim.
// Do not touch #app transform/containment or keyboard/scroll owners.
once('dialog[data-ui-slot~="sample-dialog"]::backdrop{background:rgba(0,0,0,.35)}','dialog[data-ui-slot~="sample-dialog"]::backdrop{background:rgba(0,0,0,.35)}\n@media(max-width:767px){html[data-floating="1"] dialog[data-popup-parent][data-popup-kind="standard"][data-glass=g2]::backdrop{background:#000;opacity:.35;will-change:opacity}}');
fs.writeFileSync('index.html',html);
console.log('GLASS-05 E3e native backdrop compositing candidate; original audit and thresholds unchanged');
