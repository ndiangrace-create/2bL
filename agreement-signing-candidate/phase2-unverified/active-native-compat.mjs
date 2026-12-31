import {manualConsentAtomicArgs} from './manual-consent.mjs';
import {nativeSubmissionHoldRequested,nativeSubmissionHoldReady,validSubmissionProjection,projectOwnedSubmission,nativeBundleCheckboxRequested,nativeBundleCheckboxReady,nativeNewCheckboxRequested,newRegistrationCheckboxReady} from './final-submission-hold-policy.mjs';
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
  if(a?.agreementRequired===false)return {enabled:false,...(nativeNewCheckboxRequested(env)?{checkboxNotRequired:true}:{})};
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
  if(nativeNewCheckboxRequested(env)){if(input.agreementViewed!==true||input.agreementAccepted!==true)return {enabled:false,error:'agreement-checkbox-required'};return {enabled:false,checkboxConsent:{tenant:row.tenant_id,sessionId:row.session_id,registrationId:row.id,actorId:signerId,agreement,source:'member-checkbox-agreement',confirmed:true}};}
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
// Native bundle checkbox evidence is not an online signature. Authenticated member + exact per-leg documents,
// including merge legs, are validated again transactionally by the authoritative DB wrapper.
export async function planBundleCheckbox(env,args,context){
 const b=context?.input,deps=context?.deps,t=args?.p_tenant_id;
 if(t!=='tuibile'||b?._tenantId!==t||!deps||typeof b.memberToken!=='string'||!Array.isArray(args.p_entries)||!Array.isArray(args.p_merges)||!args.p_group_id)throw Error('套組合約資料無法確認，請重新讀取後再報名');
 const member=await deps.verifyMemberSessionToken(env,t,b.memberToken);
 if(!member?.member||!signingAddressAllowed(env,member.email)||member.email.trim().toLowerCase()!==String(args.p_email??'').trim().toLowerCase())throw Error('套組報名身分無法確認，請重新登入');
 const versions=b.agreementVersions,consents=b.agreementConsent;
 if(!versions||typeof versions!=='object'||Array.isArray(versions)||!consents||typeof consents!=='object'||Array.isArray(consents))throw Error('請先閱讀並勾選各場次合約');
 const legs=[...args.p_entries.map(e=>{if(e?.row?.tenant_id!==t||String(e.row.email??'').trim().toLowerCase()!==member.email.trim().toLowerCase()||e.manual)throw Error('套組報名資料無法確認');return {registrationId:e.row.id,sessionId:e.row.session_id};}),...args.p_merges.map(e=>({registrationId:e.id,sessionId:e._sessionId}))];
 if(!legs.length||legs.length>40||new Set(legs.map(x=>x.registrationId)).size!==legs.length||legs.some(x=>typeof x.registrationId!=='string'||!x.registrationId||typeof x.sessionId!=='string'||!x.sessionId))throw Error('套組報名資料無法確認');
 const sessions=new Set(legs.map(x=>x.sessionId));
 if(Object.keys(versions).some(x=>!sessions.has(x))||Object.keys(consents).some(x=>!sessions.has(x)))throw Error('套組合約已更新，請重新閱讀');
 const actorId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,t,member.email),out=[];
 for(const leg of legs){
  const response=await deps.hGetSessionAgreement(env,{_tenantId:t,id:leg.sessionId}),raw=await response.json(),a=raw?.data??raw;
  if(a?.agreementRequired===false){if((Object.hasOwn(versions,leg.sessionId)&&versions[leg.sessionId]!=='')||Object.hasOwn(consents,leg.sessionId))throw Error('套組合約已更新，請重新閱讀');continue;}
  if(a?.agreementRequired!==true||typeof a.version!=='string'||!a.version.trim()||typeof a.title!=='string'||!a.title.trim()||typeof a.content!=='string'||!a.content.trim()||versions[leg.sessionId]!==a.version||consents[leg.sessionId]!==true)throw Error('請重新閱讀並勾選各場次最新合約');
  const agreement={title:a.title,content:a.content,version:a.version,privacyDisclosure:deps.disclosure};agreement.revision=await agreementRevision(agreement);if(!agreement.revision)throw Error('套組合約版本無法確認');
  out.push({tenant:t,sessionId:leg.sessionId,registrationId:leg.registrationId,actorId,agreement,source:'member-checkbox-agreement',confirmed:true});
 }
 return out;
}
export async function commitAtomicNativeSigning(env,{originalRpc,args,pending,dbRpc,holdContext=null}){
 const wrappers={'commit_market_registration':'bl_agreement_candidate_commit_market','create_bundle_registrations_atomic':'bl_agreement_candidate_commit_bundle'};
 if(!Object.hasOwn(wrappers,originalRpc)||!Array.isArray(pending)||pending.some(x=>x?.error))throw Error('Invalid signing commit');
 if(holdContext?.kind==='manual'){if(originalRpc!=='commit_market_registration'||pending.length!==0||!holdContext.manualConsent)throw Error('Invalid organizer manual consent scope');if(!holdContext.manualConsent.required)return dbRpc(env,originalRpc,args);if(env.AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY!=='true'||holdContext.manualConsent.enabled!==true)throw Error('Organizer manual consent unavailable');return dbRpc(env,'bl_agreement_candidate_commit_market_manual',manualConsentAtomicArgs(args,holdContext.manualConsent));}
 const k=holdContext?.kind;
 if(k==='bundle'&&nativeBundleCheckboxRequested(env)){
  if(originalRpc!=='commit_market_registration'||pending.some(x=>x?.enabled)||!await nativeBundleCheckboxReady(env,dbRpc))throw Error('套組合約確認暫時無法使用，請重試');
  const p_checkbox_consent=await planBundleCheckbox(env,args,holdContext),result=await dbRpc(env,'bl_agreement_candidate_commit_market_bundle_checkbox',{...args,p_checkbox_consent});
  if(result?.ok===true&&(result.bundleCheckboxConsentConfirmed!==true||!Number.isInteger(result.checkboxConsentCount)||result.agreementSigningPending!==false||result.agreementSigningComplete!==false))throw Error('套組合約確認結果無法確認');
  return result?.ok===true?{...result,bundleAgreementConsentAccepted:true}:result;
 }
 if(k==='ordinary'&&nativeNewCheckboxRequested(env)){
  if(originalRpc!=='commit_market_registration'||pending.length!==1||pending.some(x=>x?.enabled)||!await newRegistrationCheckboxReady(env,dbRpc))throw Error('合約同意確認暫時無法使用，請重試');
  if(pending[0]?.checkboxNotRequired===true)return dbRpc(env,originalRpc,args);
  if(!pending[0]?.checkboxConsent)throw Error('合約同意資料無法確認');
  const p_checkbox_consent=pending.filter(x=>x?.checkboxConsent).map(x=>x.checkboxConsent),result=await dbRpc(env,'bl_agreement_candidate_commit_market_checkbox',{...args,p_checkbox_consent});
  if(result?.ok===true&&(result.registrationAgreementConsentAccepted!==true||result.agreementSigningPending!==false||result.agreementSigningComplete!==false))throw Error('合約同意確認結果無法確認');
  return result;
 }
 const plans=pending.filter(x=>x?.enabled).map(x=>x.plan);
 if(!nativeSigningStageEnabled(env)||!plans.length)return dbRpc(env,originalRpc,args);
 if(plans.some(x=>!x))throw Error('Missing atomic signing plan');
 if(originalRpc==='commit_market_registration'&&nativeSubmissionHoldRequested(env,k)){if(!await nativeSubmissionHoldReady(env,dbRpc,k))throw Error('Final signature submission hold unavailable');const result=await dbRpc(env,'bl_agreement_candidate_commit_market_hold',{...args,p_signing_plans:plans,p_hold_kind:k,p_deferred_notices:holdContext.notices});if(result?.ok===true&&!validSubmissionProjection(result))throw Error('Final submission receipt status invalid');return result;}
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
