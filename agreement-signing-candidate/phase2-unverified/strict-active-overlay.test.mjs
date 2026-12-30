import assert from 'node:assert/strict';import {createStrictActiveCandidate,isolatedActiveEnvironment} from './strict-active-overlay.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
import {agreementSignerId} from './worker-adapter.mjs';import {agreementRevision} from './service.mjs';
const env={AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64)};
const provenance={beforeSha:KNOWN_ACTIVE_SHA256,activeVersion:KNOWN_ACTIVE_VERSION,candidateSha:'c'.repeat(64),reviewedCandidateSha:'c'.repeat(64)};
const tenant='fixture',sessionId='SES_1',registrationId='REG_1',email='tester@example.invalid',signerId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,tenant,email);
const agreement={title:'測試合約',content:'內容',version:'fixture-v1',privacyDisclosure:{title:'測試告知',content:'簽名用途',version:'privacy-v1'}};agreement.revision=await agreementRevision(agreement);
const scope={id:'00000000-0000-4000-8000-000000000001',tenant,sessionId,registrationId,role:'registrant',signerId,signerLabel:'測試',agreement,enabled:true,isEligibleNewRegistration:true};
let guardCalls=0,memberCalls=0,staffCalls=0,rpcCalls=0,mailCalls=0,baseCalls=0,lastBase;
const base={fetch:async(req,e,ctx)=>{baseCalls++;lastBase={req,e,ctx};return new Response('original active route',{status:202,headers:{'X-Original':'retained'}});},scheduled:()=> 'original scheduled'};
const deps={assertStagingDatabase:async()=>{guardCalls++;return true;},allowedOrigin:o=>o==='https://fixture.invalid',
 verifyMemberSessionToken:async(e,t,token)=>{memberCalls++;return token==='fixture'?{email,member:{email}}:token==='not-synthetic'?{email:'not-a-fixture@real.example',member:{}}:null;},
 loadFreshAdminAuthorization:async(e,mail,token,t)=>{staffCalls++;return {email:token==='fixture-staff'?'staff@example.invalid':'outside@real.example',tenantId:t,role:'owner'};},
 _authAllowsSession:()=>true,assertSession:async(e,t,s)=>t===tenant&&s===sessionId,
 allowDocumentExport:async()=>true,allowOnsiteRoster:async()=>true,
 dbRpc:async(e,fn)=>{rpcCalls++;if(fn==='bl_agreement_candidate_scope')return scope;if(fn==='bl_agreement_candidate_verification'||fn==='bl_agreement_candidate_find')return null;
  if(fn==='bl_agreement_candidate_challenge_start')return true;throw Error('Unexpected synthetic RPC');},
 syntheticDelivery:true,deliverCode:async(e,to,code)=>{assert.equal(to,email);assert.match(code,/^\d{6}$/);mailCalls++;return true;}
};
assert.ok(isolatedActiveEnvironment(env));assert.equal(isolatedActiveEnvironment({...env,SUPABASE_URL:'https://project.supabase.co',AGREEMENT_SIGNING_STAGING_DB:'https://project.supabase.co'}),false);
assert.throws(()=>createStrictActiveCandidate(base,deps,{...provenance,beforeSha:'d'.repeat(64)}),/provenance/);
assert.throws(()=>createStrictActiveCandidate(base,deps,{...provenance,reviewedCandidateSha:'d'.repeat(64)}),/provenance/);
const w=createStrictActiveCandidate(base,deps,provenance);assert.equal(w.scheduled(),'original scheduled');
const originalRequest=new Request('https://fixture.invalid/?action=safeDuplicateMemberCleanup',{method:'POST',body:'opaque old-body'});
const context={synthetic:true},oldEnv={...env,AGREEMENT_SIGNING_MODE:'off'};
const old=await w.fetch(originalRequest,oldEnv,context);assert.equal(old.status,202);assert.equal(old.headers.get('X-Original'),'retained');assert.equal(await old.text(),'original active route');
assert.equal(lastBase.req,originalRequest);assert.equal(lastBase.e,oldEnv);assert.equal(lastBase.ctx,context);assert.equal(guardCalls+memberCalls+staffCalls+rpcCalls+mailCalls,0);
async function call(worker,action,p,e=env,origin='https://fixture.invalid'){
 const r=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({action,...p})}),e,context);
 return {status:r.status,body:await r.json(),cache:r.headers.get('Cache-Control')};
}
const p={tenant,registrationId,role:'registrant',memberToken:'fixture'};
for(const badEnv of [oldEnv,{...env,AGREEMENT_SIGNING_TEST_ONLY:false},{...env,SUPABASE_URL:'https://project.supabase.co',AGREEMENT_SIGNING_STAGING_DB:'https://project.supabase.co'},{...env,AGREEMENT_SIGNING_STAGING_DB:'https://other.invalid'},{...env,AGREEMENT_SIGNING_OTP_KEY:env.AGREEMENT_SIGNING_IDENTITY_KEY}]){
 const out=await call(w,'agreementSigningRead',p,badEnv);assert.equal(out.status,503);
}
assert.equal(guardCalls+memberCalls+rpcCalls+mailCalls,0);
assert.equal((await call(w,'agreementSigningRead',p,env,'https://wrong.invalid')).status,403);assert.equal(memberCalls,0);
const fakeWideCors=createStrictActiveCandidate(base,{...deps,allowedOrigin:()=>true},provenance);assert.equal((await call(fakeWideCors,'agreementSigningRead',p,env,'https://real.example')).status,403);
const denied=await call(w,'agreementSigningRead',{...p,memberToken:'not-synthetic'});assert.equal(denied.body.ok,false);assert.equal(rpcCalls,0);assert.equal(mailCalls,0);
const read=await call(w,'agreementSigningRead',p);assert.ok(read.body.ok);assert.equal(read.body.verificationAvailable,true);assert.equal(read.cache,'private, no-store');
const c=await call(w,'agreementSigningChallengeStart',{...p,revision:agreement.revision});assert.ok(c.body.challengeId);assert.equal(mailCalls,1);
const deniedStaff=await call(w,'agreementSigningAdminAvailability',{tenant,sessionId,email:'outside@real.example',token:'not-fixture'});assert.equal(deniedStaff.body.agreementSigningAdminExportAvailable,false);assert.equal(deniedStaff.body.agreementSigningRosterAvailable,false);
const noMail=createStrictActiveCandidate(base,{...deps,syntheticDelivery:false},provenance);
const noMailRead=await call(noMail,'agreementSigningRead',p);assert.equal(noMailRead.body.verificationAvailable,false);
const noMailTry=await call(noMail,'agreementSigningChallengeStart',{...p,revision:agreement.revision});assert.equal(noMailTry.body.ok,false);assert.equal(mailCalls,1);
assert.equal(baseCalls,1);assert.ok(staffCalls>0);
console.log('PASS strict active candidate gate: known provenance/reviewed hash, fixture-only DB/keys, original route and context untouched, no non-synthetic auth/mail, explicit synthetic provider only, private no-store');
