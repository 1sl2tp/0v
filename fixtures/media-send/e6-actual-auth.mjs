// Staging only. No cloud key, production data, or network destination.
import {createClient} from "@supabase/supabase-js";
import {createHmac,randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {readFileSync,writeFileSync} from "node:fs";
const url=process.env.API_URL, anon=process.env.ANON_KEY, service=process.env.SERVICE_ROLE_KEY;
assert.equal(new URL(url).origin,"http://127.0.0.1:54321");
assert(anon && service);
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(url,service,opts);
const make=()=>createClient(url,anon,opts);
function ok(result,label){assert(!result.error,label+": "+(result.error?.code||result.error?.status||"error"));return result.data}
function decode(token){return JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString())}
function totp(secret){let bits=0,n=0,bytes=[];for(const c of secret.toUpperCase().replace(/=+$/,"")){const i="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);assert(i>=0);n=(n<<5)|i;bits+=5;if(bits>=8){bits-=8;bytes.push((n>>>bits)&255)}}const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac("sha1",Buffer.from(bytes)).update(counter).digest();return String((h.readUInt32BE(h[19]&15)&0x7fffffff)%1000000).padStart(6,"0")}
export async function setupActualAuth(){
 const email=randomUUID()+"@fixture.invalid",password=randomUUID()+"Aa1!";
 const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),"create local user").user.id;
 const a=make(),b=make();
 const login=async c=>ok(await c.auth.signInWithPassword({email,password}),"password sign-in").session.access_token;
 const beforeA=await login(a);assert.equal(decode(beforeA).aal,"aal1");
 const factor=ok(await a.auth.mfa.enroll({factorType:"totp",friendlyName:"fixture"}),"enroll local TOTP");
 const verify=async c=>{const challenge=ok(await c.auth.mfa.challenge({factorId:factor.id}),"TOTP challenge");if(Date.now()%30000>28000)await sleep(2200);return ok(await c.auth.mfa.verify({factorId:factor.id,challengeId:challenge.id,code:totp(factor.totp.secret)}),"verify TOTP").access_token};
 const tokenA=await verify(a);
 const tokenAClaims=decode(tokenA);assert.equal(tokenAClaims.aal,"aal2");
 // Enrolling a factor can revoke prior sessions, so sign B in only after A verifies.
 const beforeB=await login(b);assert.equal(decode(beforeB).aal,"aal1");
 await sleep(30000-Date.now()%30000+1100);
 const tokenB=await verify(b),tokenBClaims=decode(tokenB);
 assert.equal(tokenBClaims.aal,"aal2");assert.equal(tokenAClaims.sub,user);assert.equal(tokenBClaims.sub,user);assert.notEqual(tokenAClaims.session_id,tokenBClaims.session_id);
 for(const token of [tokenA,tokenB]){const res=await fetch(url+"/auth/v1/user",{headers:{apikey:anon,Authorization:"Bearer "+token}});assert.equal(res.status,200);assert.equal((await res.json()).id,user)}
 // Keep a separately issued AAL1 session alive; do not reuse B's superseded token.
 const c=make(),aal1=await login(c);assert.equal(decode(aal1).aal,"aal1");
 const parts=aal1.split(".");parts[1]=Buffer.from(JSON.stringify({...decode(aal1),aal:"aal2"})).toString("base64url");const forged=parts.join(".");
 console.log("ACTUAL AUTH PASS: local TOTP, two independently authenticated AAL2 sessions, one AAL1 control; no JWT emitted");
 return {user,A:tokenAClaims.session_id,B:tokenBClaims.session_id,tokenA,tokenB,aal1,forged,api:url,anon};
}
if(process.argv[2]==="prepare"){
 const f=process.argv[3];let src=readFileSync(f,"utf8");
 const replace=(a,b)=>{assert.equal(src.split(a).length,2,"exact source anchor drift");src=src.replace(a,b)};
 replace('import {createHandler} from "./handler.node.mjs";','import {createHandler} from "./handler.node.mjs";\nimport {setupActualAuth} from "./actual-auth.mjs";');
 replace('const actor=randomUUID(),room=randomUUID(),user=randomUUID(),A=randomUUID(),B=randomUUID(),client="0v:"+randomUUID(),body="E6 isolated owner";','const actual=await setupActualAuth();const {user,A,B}=actual;const actor=randomUUID(),room=randomUUID(),client="0v:"+randomUUID(),body="E6 isolated owner";');
 replace('const tokens=new Map([[token(A),A],[token(B),B]]);const bearer=s=>[...tokens].find(x=>x[1]===s)[0];','const tokens=new Map([[actual.tokenA,A],[actual.tokenB,B]]);const bearer=s=>[...tokens].find(x=>x[1]===s)[0];');
 // The real Auth server must validate the original bearer; fixture membership denial remains an extra restriction.
 replace('if(u.pathname==="/auth/v1/user"){const s=tokens.get(auth?.slice(7));return s&&current(s)?reply(200,{id:user}):reply(401,{})}', 'if(u.pathname==="/auth/v1/user"){const result=await original(actual.api+"/auth/v1/user",{headers:{apikey:actual.anon,Authorization:auth},redirect:"error"});if(!result.ok)return reply(401,{});const value=await result.json();const s=tokens.get(auth?.slice(7));if(s&&!current(s))return reply(401,{});return reply(200,value)}');
 replace('const prep={room,client_id:client,body,images},fin={room,client_id:client};','const prep={room,client_id:client,body,images},fin={room,client_id:client};\n const attempt=token=>handler(new Request(base+"/functions/v1/v21-media-owner-e6/issue",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(prep)}));\n assert.equal((await attempt(actual.aal1)).status,403);assert.equal((await attempt(actual.forged)).status,401);assert.deepEqual(count(),before);console.log("ACTUAL AUTH OWNER ENTRY: genuine AAL1 and forged AAL2 denied before writer");');
 replace('synthetic Auth only','actual local Auth bearer + disposable owner SQL; not production owner');
 writeFileSync(f,src);
}
