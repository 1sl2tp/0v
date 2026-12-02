// Staging-only parent optimization, exact release HTML and existing GLASS thresholds.
const fs=require('node:fs'),assert=require('node:assert/strict');
let html=fs.readFileSync('index.html','utf8');
const once=(a,b)=>{assert.equal(html.split(a).length,2,'source anchor '+a);html=html.replace(a,()=>b)};
// Native dialog remains focus/modal owner. Set its viewport while detached,
// so showModal performs only one attached layout; viewport events maintain geometry.
once('document.body.append(d);this.layout(true);d.showModal();this.layout();','this.layout(true);document.body.append(d);d.showModal();');
// E3b containment was not accepted. Keep existing CSS, gradient, backdrop and focus.
// Isolate detached-layout change alone; do not change original audit or thresholds.
fs.writeFileSync('index.html',html);
console.log('GLASS-05 E3c detached-layout only; original audit and thresholds unchanged');
