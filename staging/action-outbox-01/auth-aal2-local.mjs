// Real GoTrue AAL2, disposable PostgreSQL, exact LiveAuthAPI; no production calls.
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
const origin='http://127.0.0.1:19999',secret=process.env.FIXTURE_JWT_SECRET;
assert.equal(process.env.OUTBOX_AUTH_FIXTURE,'1');assert(secret?.startsWith('local-outbox-fixture-'));
const env={...process.env,PGHOST:'127.0.0.1',PGPORT:'5432',PGUSER:'postgres',PGDATABASE:'outbox_auth_fixture',PGPASSWORD:'fixture_only'};
for(const k of ['PGSERVICE','PGSERVICEFILE','PGHOSTADDR','PGOPTIONS'])delete env[k];
const sql=s=>execFileSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',s],{env,encoding:'utf8'}).trim();
assert.equal(sql('select current_database()'),'outbox_auth_fixture');
const claims=token=>{const parts=token.split('.');assert.equal(parts.length,3);assert.equal(JSON.parse(Buffer.from(parts[0],'base64url')).alg,'HS256');assert.equal(createHmac('sha256',secret).update(parts[0]+'.'+parts[1]).digest('base64url'),parts[2]);return JSON.parse(Buffer.from(parts[1],'base64url'))};
const idOK=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
function liveSession(c){assert(idOK(c.session_id)&&idOK(c.sub));return sql("select exists(select 1 from auth.sessions where id='"+c.session_id+"' and user_id='"+c.sub+"' and (not_after is null or not_after>now()))")==='t'}
function code(secret){let n=0,bits=0,bytes=[];for(const ch of secret.toUpperCase().replace(/=+$/,'')){const v='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);assert(v>=0);n=(n<<5)|v;bits+=5;if(bits>=8){bits-=8;bytes.push((n>>bits)&255)}}const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac('sha1',Buffer.from(bytes)).update(counter).digest(),off=h.at(-1)&15;return String((h.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0')}
const html=readFileSync('index.html','utf8'),start=html.indexOf('const LiveAuthAPI=Object.freeze({'),end=html.indexOf('// Independent live admin UI.',start);assert(start>=0&&end>start);const LiveAuthAPI=new Function(html.slice(start,end)+';return LiveAuthAPI')();
const account=randomUUID();let user=null,authCalls=0,scopeCalls=0;
const client=createClient(origin,'fixture-anon',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async(input,init)=>{
 const u=new URL(typeof input==='string'?input:input.url);assert.equal(u.origin,origin,'no external host');
 if(u.pathname==='/rest/v1/rpc/platform_account_context'){scopeCalls++;const bearer=new Headers(init?.headers).get('authorization');let c;try{c=claims(bearer.slice(7))}catch{return new Response('{}',{status:401})}if(c.sub!==user||!liveSession(c))return new Response(JSON.stringify({message:'session denied',code:'42501'}),{status:403,headers:{'content-type':'application/json'}});return new Response(JSON.stringify({allowed:true,account_class:'admin',account_id:account}),{headers:{'content-type':'application/json'}})}
 assert(u.pathname.startsWith('/auth/v1/'));authCalls++;u.pathname=u.pathname.slice('/auth/v1'.length);return fetch(u,init)
}}});
const unwrap=r=>{if(r.error)throw Error('fixture auth '+(r.error.code||r.error.status||r.error.message));return r.data};
const email='outbox-'+randomUUID()+'@example.test',password='Fixture-'+randomUUID();
const signup=unwrap(await client.auth.signUp({email,password}));user=signup.user.id;assert.notEqual(user,account);
let first=claims(signup.session.access_token);assert.equal(first.aal,'aal1');assert(liveSession(first));assert.equal((await LiveAuthAPI.inspect(client)).state,'enroll');
const enrollment=await LiveAuthAPI.enroll(client);assert(enrollment.secret);
const verified=await LiveAuthAPI.verify(client,enrollment.id,code(enrollment.secret));assert.equal(verified.state,'ready');assert.equal(verified.accountId,account);
const sess=unwrap(await client.auth.getSession()).session,second=claims(sess.access_token);assert.equal(second.aal,'aal2');assert.equal(second.sub,user);assert(liveSession(second));assert.equal(second.session_id,first.session_id);
const refreshed=unwrap(await client.auth.refreshSession()).session,third=claims(refreshed.access_token);assert.equal(third.aal,'aal2');assert.equal(third.session_id,second.session_id);assert(liveSession(third));assert.equal((await LiveAuthAPI.inspect(client)).state,'ready');
unwrap(await client.auth.signOut({scope:'local'}));assert(!liveSession(third),'server auth.sessions must revoke despite JWT lifetime');assert.equal((await LiveAuthAPI.inspect(client)).state,'guest');
assert(authCalls>=6&&scopeCalls>=3);
console.log('ACTION-OUTBOX E3 AUTH PASS: real GoTrue password/TOTP AAL1->AAL2, exact LiveAuthAPI, account distinct from auth user, signed session_id stable on refresh, PostgreSQL session fence revoked after signout; isolated only');
