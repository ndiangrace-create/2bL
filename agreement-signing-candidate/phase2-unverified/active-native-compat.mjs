import {manualConsentAtomicArgs} from './manual-consent.mjs';
import {nativeSubmissionHoldRequested,nativeSubmissionHoldReady,validSubmissionProjection,projectOwnedSubmission} from './final-submission-hold-policy.mjs';
// Production-signature-compatible candidate, isolated only; no active Worker code replacement.
import {nativeSigningStageEnabled,afterNativeHook} from './native-integration.mjs';
import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
import {knownMinor,adultEligibleOn} from './signer-age-policy.mjs';
import {productionAttested,productionAttemptFailed,signingAddressAllowed} from './production-signing-policy.mjs';
export async function planAtomicNativeSigning(env,input,prepared,{verifyMemberSessionToken,hGetSessionAgreement,disclosure}){
 const failed=input?._tenantId==='tuibile'&&productionAttemptFailed(env);
 if((!nativeSigningStageEnabled(env)&&!failed)||(productionAttested(env)&&input?._tenantId!=='tuibile'))return {enabled:false};
 try {
  const row=prepared?.row;
  if(!row||row.tenant_id!==input._tenantId||row.session_id!==input.sessionId||
      typeof row.id!=='string'||typeof row.email!=='string'||typeof row.name!=='string'||!row.name.trim())return {enabled:false,error:'signing-registration-mismatch'};
  const response=await hGetSessionAgreement(env,{_tenantId:row.tenant_id,id:row.session_id});
  const raw=await response.json();const a=raw?.data??raw;
  if(a?.agreementRequired===false)return {enabled:false};
  if(failed)return {enabled:false,error:'signing-preparation-failed'};
  if(a?.agreementRequired!==true||!a?.content?.trim())return {enabled:false,error:'signing-agreement-unavailable'};
  if(typeof a.version!=='string'||!a.version.trim()||input.agreementVersion!==a.version)
    return {enabled:false,error:'signing-agreement-changed'};
  const member=await verifyMemberSessionToken(env,row.tenant_id,input.memberToken);
  if(!member?.member||!signingAddressAllowed(env,member.email)||member.email?.trim().toLowerCase()!==row.email.trim().toLowerCase())return {enabled:false,error:'signing-identity-mismatch'};
  const agreement={title:a.title,content:a.content,version:a.version,privacyDisclosure:disclosure};
  const revision=await agreementRevision(agreement);if(!revision)return {enabled:false,error:'signing-canonical-invalid'};
  agreement.revision=revision;
  const signerId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,row.tenant_id,member.email);
  const id=crypto.randomUUID(),birth=member.member.birth??member.member.birth_date,minor=knownMinor(birth);
  return {enabled:true,scopeId:id,signerId,revision,tenant:row.tenant_id,registrationId:row.id,role:'registrant',
   plan:{id,tenant:row.tenant_id,sessionId:row.session_id,registrationId:row.id,signerId,signerLabel:row.name,
    expectedEmail:member.email,agreement,paperRequiredReason:minor===true?'guardian':null,adultEligibleOn:minor===true?adultEligibleOn(birth):null}};
 }catch{return {enabled:false,error:'signing-preparation-failed'};}
}
/* Preserve the actual original RPC and argument object exactly when disabled. When
 * enabled only change RPC name and append p_signing_plans. No old RPC replacement,
 * no global trigger queue left across network calls. Do not call after a write.
 */
export async function commitAtomicNativeSigning(env,{originalRpc,args,pending,dbRpc,holdContext=null}){
 const wrappers={'commit_market_registration':'bl_agreement_candidate_commit_market','create_bundle_registrations_atomic':'bl_agreement_candidate_commit_bundle'};
 if(!Object.hasOwn(wrappers,originalRpc)||!Array.isArray(pending)||pending.some(x=>x?.error))throw Error('Invalid signing commit');
 if(holdContext?.kind==='manual'){if(originalRpc!=='commit_market_registration'||pending.length!==0||!holdContext.manualConsent)throw Error('Invalid organizer manual consent scope');if(!holdContext.manualConsent.required)return dbRpc(env,originalRpc,args);if(env.AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY!=='true'||holdContext.manualConsent.enabled!==true)throw Error('Organizer manual consent unavailable');return dbRpc(env,'bl_agreement_candidate_commit_market_manual',manualConsentAtomicArgs(args,holdContext.manualConsent));}
 const plans=pending.filter(x=>x?.enabled).map(x=>x.plan);
 if(!nativeSigningStageEnabled(env)||!plans.length)return dbRpc(env,originalRpc,args);
 if(plans.some(x=>!x))throw Error('Missing atomic signing plan');
 const k=holdContext?.kind;if(originalRpc==='commit_market_registration'&&nativeSubmissionHoldRequested(env,k)){if(!await nativeSubmissionHoldReady(env,dbRpc,k))throw Error('Final signature submission hold unavailable');const result=await dbRpc(env,'bl_agreement_candidate_commit_market_hold',{...args,p_signing_plans:plans,p_hold_kind:k,p_deferred_notices:holdContext.notices});if(result?.ok===true&&!validSubmissionProjection(result))throw Error('Final submission receipt status invalid');return result;}
 return dbRpc(env,wrappers[originalRpc],{...args,p_signing_plans:plans});
}
export async function atomicSigningDescriptors(env,pending,dbRpc,result=null){
 const out=[];
 for(const p of pending){
  if(result?.replayed===true&&p?.enabled){
   try{const sc=await dbRpc(env,'bl_agreement_candidate_scope',{t:p.tenant,r:p.registrationId,k:'registrant',a:p.signerId});
   if(sc?.enabled&&sc.sessionId===p.plan.sessionId&&sc.signerId===p.signerId){const d={registrationId:p.registrationId,sessionId:p.plan.sessionId,agreementSigningAvailable:true,agreementSigningRole:'registrant'};if(env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true')try{const v=await dbRpc(env,'bl_agreement_candidate_submission_status',{t:p.tenant,s:p.plan.sessionId,r:p.registrationId,k:'registrant',a:p.signerId});if(validSubmissionProjection(v,{owner:true}))Object.assign(d,projectOwnedSubmission(v));}catch{}out.push(d);}}catch{/* committed registration remains successful even if descriptor read fails */}
   continue;
  }
  const d=await afterNativeHook(env,p,dbRpc);if(d.agreementSigningAvailable){const descriptor={...d.agreementSigning,sessionId:p.plan.sessionId};if(env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true')try{const v=await dbRpc(env,'bl_agreement_candidate_submission_status',{t:p.tenant,s:p.plan.sessionId,r:p.registrationId,k:'registrant',a:p.signerId});if(validSubmissionProjection(v,{owner:true}))Object.assign(descriptor,projectOwnedSubmission(v));}catch{}out.push(descriptor);}
 }
 return out;
}
