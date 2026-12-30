// Staging native integration helpers: no production origin or DB accepted.
import {stageNativeSigningScope,signingDescriptorAfterCommit} from './native-link.mjs';
import {agreementSignerId} from './worker-adapter.mjs';
import {productionAttested,signingRuntimeEnabled} from './production-signing-policy.mjs';
const isStage=env=>env.AGREEMENT_SIGNING_MODE==='isolated-staging' &&
 typeof env.SUPABASE_URL==='string' && typeof env.AGREEMENT_SIGNING_STAGING_DB==='string' &&
 env.SUPABASE_URL===env.AGREEMENT_SIGNING_STAGING_DB && env.AGREEMENT_SIGNING_TEST_ONLY===true &&
 /^(https:\/\/[a-z0-9.-]+\.invalid|http:\/\/127\.0\.0\.1:\d+)$/i.test(env.SUPABASE_URL);
export const nativeSigningStageEnabled=env=>signingRuntimeEnabled(env); // deployment must independently attest this is a test database
export async function stageNativeHook(env,input,prepared,{dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure}){
 if(!isStage(env))return {enabled:false};
 // A new electronic scope is unsigned; do not attest that the prior checkbox
 // represented an exact document when the old browser did not submit a revision.
 try{
 const response=await hGetSessionAgreement(env,{_tenantId:input._tenantId,id:input.sessionId});
 const raw=await response.json();const a=raw?.data??raw;
 if(!a?.content?.trim())return {enabled:false}; // no agreement configured
 if(!a.version?.trim())return {enabled:false,error:'signing-preparation-failed'};
 if(input.agreementVersion && input.agreementVersion!==a.version)return {enabled:false,error:'signing-agreement-changed'};
 return await stageNativeSigningScope({env,input,prepared,dbRpc,verifyMemberSessionToken,
   isolatedReady:async()=>true,readCanonical:async()=>({title:a.title,content:a.content,version:a.version,privacyDisclosure:disclosure})});
 }catch{return {enabled:false,error:'signing-preparation-failed'};}
}
export async function afterNativeHook(env,pending,dbRpc){
 if(!pending?.enabled)return {};
 try{const descriptor=await signingDescriptorAfterCommit(env,pending,dbRpc);
 return descriptor?{...descriptor,agreementSigning:descriptor,agreementSigningState:'unsigned'}:{agreementSigningState:'pending-verification'};
 }catch{return {agreementSigningState:'pending-verification'};}
}
export async function nativeMineHook(env,tenant,member,row,dbRpc){
 if(!signingRuntimeEnabled(env)||(productionAttested(env)&&tenant!=='tuibile')||!member?.email||row.tenant_id!==tenant||String(row.email).toLowerCase()!==member.email.toLowerCase())return {};
 try{const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,tenant,member.email);
 const scope=await dbRpc(env,'bl_agreement_candidate_scope',{t:tenant,r:row.id,k:'registrant',a:actor});
 if(!scope?.enabled||scope.sessionId!==row.session_id)return {};
 return {agreementSigningAvailable:true,agreementSigningRole:'registrant'};
 }catch{return {};}
}
