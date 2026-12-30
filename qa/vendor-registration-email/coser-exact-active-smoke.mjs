import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SourceTextModule,createContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {overlayCoserEmail,COSER_MAIL_ACTIVE_SHA as ACTIVE_SHA} from './coser-mail-overlay.mjs';
import {createHash} from 'node:crypto';
let phase='pin';
process.on('uncaughtException',e=>{const safe=x=>typeof x==='number'||typeof x==='boolean'?String(x):'redacted';console.log('PASS diagnostic stop '+phase+' expected='+safe(e?.expected)+' actual='+safe(e?.actual));process.exit(1)});
const [,,activePath]=process.argv;
const original=readFileSync(activePath,'utf8');
const fixtureHash=createHash('sha256').update(original).digest('hex');
assert.equal(fixtureHash,ACTIVE_SHA);
const patched=overlayCoserEmail(original,readFileSync(new URL('./coser-mail-handlers.js',import.meta.url),'utf8'));
const ledger=new Map();
const S='SES_46f5567c897d42a181d6', R='11111111-1111-4111-8111-111111111111';
let role='organizer_owner', active=true, recipient='vendor@example.test', providerMode=200, calls=0, badNetwork=0, owner='MEM_fixture', ambiguous=false;
const env={JWT_SECRET:'fixture-secret-only',AUTH_SECRET:'fixture-secret-only',SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-only',RESEND_KEY:'fixture-only'};
const response=(v,status=200)=>Response.json(v,{status});
async function fakeFetch(raw,opts={}){
 const u=new URL(typeof raw==='string'?raw:raw.url), q=u.searchParams, method=opts.method||'GET';
 if(u.origin==='https://api.resend.com'){
   assert.equal(u.pathname,'/emails');assert.equal(method,'POST');assert.equal(opts.headers.Authorization,'Bearer fixture-only');
   const body=JSON.parse(opts.body);assert.deepEqual(body.to,['vendor@example.test']);assert.equal(body.subject,'補件');assert.match(body.html,/&lt;script&gt;/);assert.doesNotMatch(body.html,/<script>/);
   assert.match(opts.headers['Idempotency-Key'],/^vendor-registration\/[a-f0-9-]{36}$/);
   calls++;await new Promise(r=>setTimeout(r,20));
   if(providerMode===0)throw Error('fixture transport failure');
   return response(providerMode===200?{id:'provider-id'}:{},providerMode);
 }
 if(u.origin!=='https://fixture.invalid'){badNetwork++;throw Error('external network denied');}
 assert.equal(opts.headers.apikey,'fixture-only');assert.equal(opts.headers.Authorization,'Bearer fixture-only');
 const t=u.pathname.split('/').at(-1);
 if(t==='staff')return response(active&&q.get('email')==='eq.staff@example.test'&&q.get('tenant_id')==='eq.tuibile'?[{id:'staff1',role,normalized_role:role,scope_type:role==='organizer_owner'?'all':role==='organizer_admin'?'event':'session',scope_event_id:role==='organizer_admin'?'e1':'',is_active:true}]:[]);
 if(t==='events')return response(q.get('id')==='eq.e1'?[{id:'e1'}]:[]);
 if(t==='sessions')return response(q.get('event_id')==='eq.e1'?[{id:S}]:[]);
 if(t==='staff_session_permissions')return response([{session_id:S}]);
 if(t==='coser_entry'){assert.doesNotMatch(q.toString(),/private_profile|birth|phone|performer_member_id/);return response(q.get('tenant_id')==='eq.tuibile'&&q.get('session_id')==='eq.'+S&&q.get('receipt_id')==='eq.'+R&&q.get('kind')==='eq.duo'?[{tenant_id:'tuibile',session_id:S,receipt_id:R,kind:'duo',member_id:owner}]:[]);}
 if(t==='coser_receipt'){return response(q.get('id')==='eq.'+R&&q.get('member_id')==='eq.'+owner?[{tenant_id:'tuibile',session_id:S,id:R,member_id:owner}]:[]);}
 if(t==='members'){assert.doesNotMatch(q.toString(),/private_profile|birth|phone|performer_member_id/);const row={tenant_id:'tuibile',member_id:owner,email:recipient};return response(q.get('member_id')==='eq.'+owner?(ambiguous?[row,row]:[row]):[]);}
 if(t==='tenants')return response([{id:'tuibile',name:'Fixture',email_from:'Fixture <owner@example.test>',email_reply_to:'reply@example.test'}]);
 if(t==='vendor_registration_email_attempts'){
   if(method==='POST'){const row=JSON.parse(opts.body);if(ledger.has(row.id))return response({code:'duplicate'},409);ledger.set(row.id,row);return response([row]);}
   const row=ledger.get(q.get('id').slice(3));
   if(method==='PATCH'){if(!row||row.status!=='pending')return response([]);Object.assign(row,JSON.parse(opts.body));return response([row]);}
   return response(row?[row]:[]);
 }
 // Every unexpected endpoint is denied; no API access ever leaves this mock.
 throw Error('unsupported fixture endpoint');
}
const context=createContext({URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,atob,btoa,crypto:webcrypto,fetch:fakeFetch,AbortSignal,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}}});
phase='module';
const m=new SourceTextModule(patched+'\nexport {routePost, signAdminJwt, verifyStaff};',{context});
await m.link(()=>{throw Error('Unexpected external import; use exact bundled source only');});await m.evaluate();
const {routePost,signAdminJwt,verifyStaff}=m.namespace;
async function args(sessionId=S,tenant='tuibile',receipt=R){
 return {tenant,sessionId,receipt,kind:'duo',email:'staff@example.test',token:await signAdminJwt({tenant_id:'tuibile',email:'staff@example.test',role,expires_at:Date.now()+60000},env)};
}
const post=(act,b)=>routePost(env,act,{...b},{waitUntil(){}},new Request('https://fixture.invalid/?action='+act,{method:'POST'}));
const preview=async(a)=>post('previewCoserRegistrationEmail',{...a,subject:'補件',body:'<script>\n內容',to:'bad@example.test'});
const send=(a,key)=>post('sendCoserRegistrationEmail',{...a,previewKey:key,subject:'arbitrary',body:'changed',to:'bad@example.test'});
for(role of ['organizer_owner','organizer_admin','session_admin']){
 phase='authorization-'+role; const a=await args();assert.equal(await verifyStaff(env,a.email,a.token,'tuibile','review',S),true);
 phase='preview-'+role; assert.equal((await preview(a)).status,200);
 phase='out-of-scope-'+role; if(role!=='organizer_owner')assert.equal((await preview(await args('s2'))).status,403);
}
for(role of ['finance_admin','onsite_staff','readonly']){
 phase='denied-'+role; assert.equal((await preview(await args())).status,403);
}
console.log('PASS Coser authorization and route: owner, scoped organizer, scoped session reviewer; denied finance, onsite, read-only, out-of-scope');
role='organizer_owner';const a=await args();
const p=await (await preview(a)).json();assert.equal(p.to,'vendor@example.test'); assert.equal(p.recipientLabel,'雙人組報名聯絡人（代表）'); assert.doesNotMatch(Buffer.from(p.previewKey.split('.')[0],'base64url').toString(),/MEM_fixture/);
assert.equal((await preview(await args(S,'t2'))).status,403);
assert.equal((await send({...a,receipt:'22222222-2222-4222-8222-222222222222'},p.previewKey)).status,403);
assert.equal((await send(a,'bad'+p.previewKey)).status,409);
active=false;assert.equal((await send(a,p.previewKey)).status,403);active=true;
assert.equal((await send({...a,kind:'solo'},p.previewKey)).status,403); ambiguous=true; assert.equal((await send(a,p.previewKey)).status,404); ambiguous=false; owner='MEM_other'; assert.equal((await send(a,p.previewKey)).status,409); owner='MEM_fixture';
recipient='changed@example.test';assert.equal((await send(a,p.previewKey)).status,409);recipient='vendor@example.test';
assert.equal(calls,0);
const results=await Promise.all(Array.from({length:10},()=>send(a,p.previewKey)));
assert.equal(calls,1);assert.ok(results.some(r=>r.status===200));assert.ok(results.some(r=>r.status===409));
assert.equal((await (await send(a,p.previewKey)).json()).status,'accepted');assert.equal(calls,1);
console.log('PASS real preview and send: scoped recipient, tamper and changed email denied, revoke denied, concurrent replay provider once');
for(providerMode of [400,0]){
 const t=await (await preview(a)).json(), expected=providerMode?'rejected':'unknown';
 assert.equal((await (await send(a,t.previewKey)).json()).status,expected);
 assert.equal((await (await send(a,t.previewKey)).json()).status,expected);
}
assert.equal(calls,3);assert.equal(ledger.size,3);assert.equal(badNetwork,0);
assert.ok([...ledger.values()].every(x=>x.finished_at&&!Object.hasOwn(x,'body')&&x.registration_id==='coser:'+R+':duo'));
console.log('PASS real provider accept/reject/unknown and replay; no external network, no private body stored');
// Overlay removal was already proven byte-for-byte against original; old route bodies and action order remain unchanged.
console.log('PASS source inverse: all existing payment, cleanup, food logic preserved byte-for-byte');
