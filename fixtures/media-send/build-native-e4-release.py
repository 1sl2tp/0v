# Build a device fixture from the exact new candidate; never deploy.
import hashlib,json,sys
from pathlib import Path
root=Path(sys.argv[1]); native=Path(sys.argv[2]); baseline=Path(sys.argv[3])
blob=lambda b:hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
old=baseline.read_bytes()
src=(root/"index.html").read_bytes()
v=json.loads((root/"version.json").read_text())
assert blob(old)=="e876e2c0db66db052a40f5f763f8a1444ad6afad"
assert blob(src)==v["gitBlobSha"]=="a56a6aa282072d750cb901fe0090a69893105f69"
assert src==(root/v["snapshot"]).read_bytes()
p=native/"index.html"; b=p.read_bytes()
assert blob(b)=="11c10fd5a828a36a139602728d0190a1b2a05b51"
def cut(raw,start,end):
    a=raw.index(start); z=raw.index(end,a+len(start))
    return raw[a:z]
for start,updated,end in [
    (b"const ActionController=(()=>{",b"const ActionController=(()=>{",b"const MediaController="),
    (b" const mediaPending=new Map();",b" const mediaPending=new Map();",b" const mediaOwnerReady="),
    (b" async function sendOwnerMedia(approval=null){",b" async function sendOwnerMedia(approval=null,shared=null){",b" async function signout(){"),
]:
    previous=cut(old,start,end)
    assert b.count(previous)==1
    b=b.replace(previous,cut(src,updated,end))
# The old isolated fixture incorrectly retained the production-only mediaOwnerReady
# gate. Fix ONLY the synthetic fixture, not the real release's origin policy.
anchor=b"const mediaOwnerReady=contact=>location.origin==='https://1sl2tp.github.io'"
assert b.count(anchor)==1
b=b.replace(anchor,b"const mediaOwnerReady=contact=>isSecureContext&&location.hostname!=='1sl2tp.github.io'")
assert b"connect-src 'none'" in b and b"vtqhbhrkdxirqeqkgylo.supabase.co" not in b
assert b"location.hostname==='1sl2tp.github.io'" in b
assert b"const sharedMediaReleaseEnabled=false;" in b
assert b"new URLSearchParams(location.search).get('sharedintent')" not in b
p.write_bytes(b)
sdk=native/"fixture-sdk.js"
data=sdk.read_text()
assert data.count("5c7cd2f30356a988340c6e0e78e032bb410292ec")==2
data=data.replace("5c7cd2f30356a988340c6e0e78e032bb410292ec","8f64f26dd935cec8f59d2ab1286fca051791ee56")
data=data.replace("syntheticAuth:true,productionNetworkBlocked:true","candidateBlob:'"+v["gitBlobSha"]+"',sharedReleaseEnabled:false,syntheticAuth:true,productionNetworkBlocked:true")
sdk.write_text(data)
(native/"README.txt").write_text("""TEST ONLY / Native E4 v13.308
Exact candidate 8f64f26, blob a56a6aa282072d750cb901fe0090a69893105f69.
Unzip and serve all files on an isolated HTTPS origin trusted by the iPhone.
NEVER host on 1sl2tp.github.io or use customer data. CSP blocks network; fixture Auth only.
Safari and Add to Home Screen standalone PWA, on physical iPhone:
1. Open fixture; choose Khách media mẫu and two generated PNG samples.
2. Enter Caption kiểm thử phục hồi ảnh; tap send repeatedly (20); lost ACK.
3. Reload, reselect same images and exact caption, retry. One canonical row/two images.
4. Verify keyboard open/close, switch conversation, native save/share/cancel/copy, file retry.
5. Open TEST 308 report and copy report plus observed native behavior for each mode.
Shared release gate is OFF until official owner capability is authorized. This package
only tests native legacy path, not shared release activation, real Auth, or production.
Artifact build/desktop smoke is not physical Native E4 PASS.
""")
print("NATIVE PACKAGE SOURCE PASS: candidate blob, exact changed regions, isolated media gate fixed, CSP blocks network; physical E4 pending")
