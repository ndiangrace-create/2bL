import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';
import {receiveCoserSigningHook} from './coser-receive-hook.mjs';
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {claimPartnerLink} from './invite.mjs';
import {deliverNextPartnerInvitation} from './invite-outbox.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args);
await db.exec('create role anon;create role authenticated;create role service_role;');
for(const f of ['private-proof.sql','adapter.sql','five-kind-fixture.sql','coser-receive.sql','invite.sql','invite-outbox.sql','mine.sql'])await db.exec(readFileSync(f,'utf8'));
const t='tuibile',s='SES_46f5567c897d42a181d6',v='261230-2',a='player1@example.invalid',b='player2@example.invalid';
const env={AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',AGREEMENT_SIGNING_MAIL_MODE:'synthetic-idempotent',AGREEMENT_SIGNING_MAIL_KEY_ID:'fixture-key',AGREEMENT_SIGNING_MAIL_KEY:'c'.repeat(64),AGREEMENT_SIGNING_INVITE_KEY:'d'.repeat(64),AGREEMENT_SIGNING_FRONTEND_URL:'https://fixture.invalid/'};
const dbRpc=async(_env,fn,args)=>{const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):['plans','deliveries'].includes(k)?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}};
const verifyMemberSessionToken=async(e,tenant,token)=>{const email=token==='p1'?a:token==='p2'?b:null;return tenant===t&&email?{email,payload:{member_id:email},member:{email,name:token==='p1'?'選手一':'選手二',birth:'1999-01-01'}}:null;};
await q("insert into public.coser_event_config values($1,$2,true,now()-interval '1 day',now()+interval '1 day')",[t,s]);
await q("insert into public.coser_native_settings values($1,$2,true,true,now()+interval '1 day')",[t,s]);
const kinds=['solo','duo','talent','debut','photographer'],cfg={},entries={},req=crypto.randomUUID(),h='e'.repeat(64);
for(const k of kinds){
 cfg[k]={displayName:k+'組',rule:'合成 '+k+' 的獨立條文',version:v};
 await q('insert into public.coser_event_option values($1,$2,$3,true,10,$4,$5)',[t,s,k,v,cfg[k].rule]);
 entries[k]={rule_version:v,summary:'測試 '+k,protected_ref:crypto.randomUUID()};
 if(k==='duo'){entries[k].duo_pair_hmac=h;await q("insert into public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) values($1,$2,$3,$4,$5,$6,$7,'{\"photoMode\":\"later\"}','{}',now()+interval '1 day')",[entries[k].protected_ref,t,s,a,req,h,v]);}
 if(k==='talent'||k==='debut'){
  await q('insert into public.coser_wire_staged_show(t,s,m,request_id,kind,hash,ref,photo_ref) values($1,$2,$3,$4,$5,$6,$7,$8)',[t,s,a,req,k,h,entries[k].protected_ref,crypto.randomUUID()]);
 }
}
entries.talent.performer_member_id=b;
const reviewed={duo:{players:[{name:'選手一',email:a,birth:'1999-01-01'},{name:'選手二',email:b,birth:'1998-01-01'}]},solo:{},talent:{performer:'partner'},debut:{performer:'applicant'},photographer:{}};
const input={binding:{tenant:t,sessionId:s,memberId:a,requestId:req,hmac:h,entries},reviewed,memberToken:'p1',
 readPublicSettings:async()=>cfg,verifyMemberSessionToken,dbRpc,disclosure:signingDisclosure,sourceReceiptVerified:async()=>true};
const out=await receiveCoserSigningHook(env,input);assert.equal(out.ok,true);
assert.deepEqual(out.agreementSigning.map(x=>x.agreementSigningRole).sort(),['debut','duo-1','photographer','solo']);
const again=await receiveCoserSigningHook(env,input);assert.ok(again.replayed);assert.deepEqual(again.agreementSigning.map(x=>x.agreementSigningRole).sort(),['debut','duo-1','photographer','solo']);
assert.equal((await q('select count(*)::int n from public.coser_receipt')).rows[0].n,1);
assert.equal((await q('select count(*)::int n from public.coser_entry')).rows[0].n,5);
assert.equal((await q('select count(*)::int n from bl_agreement_private.signing_scopes')).rows[0].n,6);
let delivered;
const mail=await deliverNextPartnerInvitation(env,{tenant:t,sessionId:s,dbRpc,provider:{synthetic:true,idempotent:true,send:async m=>{delivered=m;return {accepted:true}}}});assert.equal(mail.state,'sent');assert.equal(delivered.recipient,b);
const token=new URL(delivered.url).hash.split('=')[1],codes={};
const worker=wrapAgreementSigning({fetch:async()=>new Response('native')},{dbRpc,verifyMemberSessionToken,claimPartnerInvite:claimPartnerLink,assertStagingDatabase:async()=>true,allowedOrigin:o=>o==='https://fixture.invalid',assertSession:async(e,tenant,sid)=>tenant===t&&sid===s,loadFreshAdminAuthorization:async()=>null,_authAllowsSession:()=>false,deliverCode:async(e,addr,code)=>{codes[addr]=code;return true;}});
async function call(action,p){const res=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action,...p})}),env);return res.json();}
assert.equal((await call('agreementSigningInviteClaim',{tenant:t,memberToken:'p2',inviteToken:token})).agreementSigningRole,'duo-2');
for(const [memberToken,expected] of [['p1',['debut','duo-1','photographer','solo']],['p2',['duo-2','talent']]]){
 const mine=await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken});
 assert.ok(mine.ok&&mine.complete);assert.deepEqual(mine.records.map(x=>x.agreementSigningRole).sort(),expected);
 for(const item of mine.records){
  assert.equal(item.registrationId,out.receipt);assert.equal(item.agreementSigningState,'unsigned');
  const p={tenant:t,registrationId:item.registrationId,role:item.agreementSigningRole,memberToken};
  const canonical=await call('agreementSigningRead',p);assert.equal(canonical.agreement.version,v);assert.equal(canonical.agreement.content,cfg[p.role.startsWith('duo-')?'duo':p.role].rule);
  const wrong=await call('agreementSigningRead',{...p,memberToken:memberToken==='p1'?'p2':'p1'});assert.equal(wrong.ok,false);
 }
}
assert.equal((await call('agreementSigningMine',{tenant:'other',sessionId:s,memberToken:'p2'})).ok,false);
assert.equal((await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken:'bad'})).ok,false);
// All six roles independently verify and sign; no shared version hash across different kinds.
const revisions=new Map();
for(const [memberToken,roles,addr] of [['p1',['debut','duo-1','photographer','solo'],a],['p2',['duo-2','talent'],b]]){
 for(const role of roles){
  const p={tenant:t,registrationId:out.receipt,role,memberToken};
  const r=await call('agreementSigningRead',p);revisions.set(role,r.agreement.revision);p.revision=r.agreement.revision;
  const challenge=await call('agreementSigningChallengeStart',p);assert.ok(challenge.challengeId);
  assert.ok((await call('agreementSigningChallengeVerify',{...p,challengeId:challenge.challengeId,code:codes[addr]})).ok);
  const signed=await call('agreementSigningSubmit',{...p,requestId:crypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}});
  assert.equal(signed.state,'signed');
 }
}
assert.equal(revisions.get('duo-1'),revisions.get('duo-2'));assert.equal(new Set(revisions.values()).size,5);
assert.equal((await q('select count(*)::int n from bl_agreement_private.signed_proofs')).rows[0].n,6);
assert.equal((await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken:'p2'})).records.every(x=>x.agreementSigningState==='signed'),true);
await db.close();console.log('PASS SYNTHETIC five-kind extension: one receipt five entries six actual scope/proof records; exact five canonical revisions; representative four and partner two owner-only descriptors; partner invite and independent OTP signatures');
