import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
/* Invoke only after native prepareRegistration succeeds, BEFORE the existing
 * INSERT / capacity claim. For new bundle legs invoke individually; never for merges.
 * The caller must return explicit pending descriptor iff INSERT commits and scope
 * read-back confirms the exact immutable revision; do not create a second registration.
 * Contract resolver must return the authoritative active saved version and exact privacy
 * disclosure shown on this path. Never trust submitted contract text.
 */
export async function stageNativeSigningScope({env,input,prepared,readCanonical,verifyMemberSessionToken,dbRpc,isolatedReady}){
 if(!await isolatedReady(env))return {enabled:false};
 const row=prepared?.row;
 if(!row||typeof row.id!=='string'||typeof row.tenant_id!=='string'||row.tenant_id!==input._tenantId||
    row.session_id!==input.sessionId||typeof row.email!=='string'||typeof row.name!=='string'||!row.name.trim()||
    typeof input.memberToken!=='string'||!input.memberToken)return {enabled:false,error:'signing-preparation-failed'};
 const m=await verifyMemberSessionToken(env,row.tenant_id,input.memberToken);
 if(!m?.member||m.email?.trim().toLowerCase()!==row.email.trim().toLowerCase())return {enabled:false,error:'signing-preparation-failed'};
 const agreement=await readCanonical(env,{tenant:row.tenant_id,sessionId:row.session_id,prepared});
 const revision=agreement&&await agreementRevision(agreement);
 // No fallback. Current template must be authoritative for this exact registration.
 if(!revision||!agreement.privacyDisclosure)return {enabled:false,error:'signing-preparation-failed'};
 const signerId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,row.tenant_id,m.email);
 const scopeId=crypto.randomUUID();
 const canonical={title:agreement.title,content:agreement.content,version:agreement.version,revision,
   privacyDisclosure:{title:agreement.privacyDisclosure.title,content:agreement.privacyDisclosure.content,version:agreement.privacyDisclosure.version}};
 const staged=await dbRpc(env,'bl_agreement_candidate_stage_native',{q:{id:scopeId,tenant:row.tenant_id,
    sessionId:row.session_id,registrationId:row.id,signerId,signerLabel:row.name,expectedEmail:m.email,agreement:canonical}});
 if(staged!==true)return {enabled:false,error:'signing-preparation-failed'};
 return {enabled:true,scopeId,signerId,revision,registrationId:row.id,tenant:row.tenant_id,role:'registrant'};
}
export async function signingDescriptorAfterCommit(env,pending,dbRpc){
 if(!pending?.enabled)return null;
 const s=await dbRpc(env,'bl_agreement_candidate_scope',{t:pending.tenant,r:pending.registrationId,k:pending.role,a:pending.signerId});
 if(!s?.enabled||s.id!==pending.scopeId||s.agreement?.revision!==pending.revision)return null;
 return {registrationId:pending.registrationId,agreementSigningAvailable:true,agreementSigningRole:pending.role};
}
