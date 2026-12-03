// Staging-only parent optimization, exact release HTML and existing GLASS thresholds.
const fs=require('node:fs'),assert=require('node:assert/strict');
let html=fs.readFileSync('index.html','utf8');
const once=(a,b)=>{if(html.includes(b)){assert.equal(html.split(b).length,2,'duplicate applied anchor '+a);return}assert.equal(html.split(a).length,2,'source anchor '+a);html=html.replace(a,()=>b)};
// Native dialog remains focus/modal owner. Set its viewport while detached,
// so showModal performs only one attached layout; viewport events maintain geometry.
once('document.body.append(d);this.layout(true);d.showModal();this.layout();','this.layout(true);document.body.append(d);d.showModal();');
// v13.316 uses the shared static rgba backdrop in release HTML.
// Do not reapply the retired opacity-layer experiment; the existing audit must
// measure and assert the same paint contract as the candidate runtime.
assert(html.includes('/* Static modal dimming uses the shared rgba backdrop above; no forced opacity layer. */'));
fs.writeFileSync('index.html',html);
console.log('GLASS-05 E3f shared static backdrop candidate; original audit and thresholds unchanged');
