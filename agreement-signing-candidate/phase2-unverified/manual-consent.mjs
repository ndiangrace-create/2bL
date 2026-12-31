// Isolated organizer attestation: no member signature, no OTP, no new permission.
import {agreementRevision} from './service.mjs';
import {agreementSignerId} from './worker-adapter.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
export async function manualConsentPlan(env,body,ses,{hGetSessionAgreement,loadFreshAdminAuthorization,_authAllowsSession}){
 if(body?._tenantId!=='tuibile'||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||env.AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY!=='true')return {enabled:false,required:false};
 if(!ses||ses.tenant_id!==body._tenantId||ses.id!==body.sessionId)throw Error('場次資料無法確認，請重新預覽');
 const auth=await loadFreshAdminAuthorization(env,body.email,body.token,body._tenantId);
 if(!auth||auth.tenantId!==body._tenantId||auth.capabilities?.canManageRegistrations!==true||!_authAllowsSession(auth,ses.id))throw Error('無權限');
 const raw=await (await hGetSessionAgreement(env,{_tenantId:body._tenantId,id:body.sessionId})).json(),a=raw?.data??raw;
 if(a?.agreementRequired===false&&ses.agreement_required===false)return {enabled:true,required:false};
 if(a?.agreementRequired!==true||typeof a.title!=='string'||!a.title.trim()||typeof a.content!=='string'||!a.content.trim()||typeof a.version!=='string'||!a.version.trim())throw Error('活動合約資料無法確認，請重新預覽');
 const agreement={title:a.title,content:a.content,version:a.version,privacyDisclosure:signingDisclosure};agreement.revision=await agreementRevision(agreement);if(!agreement.revision)throw Error('活動合約版本無法確認');
 const actorId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,body._tenantId,auth.email,'staff');
 return {enabled:true,required:true,tenant:body._tenantId,sessionId:ses.id,actorId,agreement};
}
export function manualConsentPreview(plan){if(!plan?.enabled)return {};return plan.required?{manualConsentRequired:true,manualConsentAgreement:{title:plan.agreement.title,version:plan.agreement.version,revision:plan.agreement.revision}}:{manualConsentRequired:false};}
export function assertManualConsent(body,plan){
 if(!plan?.required)return;
 if(body?.manualConsentConfirmed!==true||body.manualConsentAgreementVersion!==plan.agreement.version||body.manualConsentAgreementRevision!==plan.agreement.revision)throw Error('請先確認已取得報名者本人同意本活動合約及個資告知；若合約有更新，請重新預覽確認。');
}
export function manualConsentAtomicArgs(args,plan){
 if(!plan?.required||!Array.isArray(args?.p_entries)||args.p_entries.length!==1||args.p_tenant_id!==plan.tenant||!args.p_entries[0]?.manual||args.p_entries[0]?.row?.tenant_id!==plan.tenant||args.p_entries[0]?.row?.session_id!==plan.sessionId||typeof args.p_entries[0]?.row?.id!=='string')throw Error('主辦代報資料無法確認');
 return {...args,p_manual_consent:{registrationId:args.p_entries[0].row.id,tenant:plan.tenant,sessionId:plan.sessionId,actorId:plan.actorId,agreement:plan.agreement,source:'organizer-confirmed-applicant-consent',confirmed:true}};
}

export async function manualConsentSavedEvidence(env,body,registrationId,{dbRpc,loadFreshAdminAuthorization,_authAllowsSession}){
 if(body?._tenantId!=='tuibile'||env.AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY!=='true'||typeof registrationId!=='string'||!registrationId)return {};
 try{const a=await loadFreshAdminAuthorization(env,body.email,body.token,body._tenantId);if(!a||a.tenantId!==body._tenantId||a.capabilities?.canManageRegistrations!==true||!_authAllowsSession(a,body.sessionId))return {};
 const v=await dbRpc(env,'bl_agreement_candidate_manual_consent_status',{t:body._tenantId,s:body.sessionId,r:registrationId});
 if(v?.manualConsentConfirmed!==true||v.manualConsentSource!=='organizer-confirmed-applicant-consent'||typeof v.manualConsentConfirmedAt!=='string'||!Number.isFinite(Date.parse(v.manualConsentConfirmedAt))||typeof v.agreementVersion!=='string'||!/^[a-f0-9]{64}$/.test(v.agreementRevision??'')||v.agreementSigningComplete!==false)return {};
 return {manualConsentConfirmed:true,manualConsentSource:v.manualConsentSource,manualConsentConfirmedAt:v.manualConsentConfirmedAt,agreementVersion:v.agreementVersion,agreementRevision:v.agreementRevision,agreementSigningPending:false,agreementSigningComplete:false};
 }catch{return {};}
}
