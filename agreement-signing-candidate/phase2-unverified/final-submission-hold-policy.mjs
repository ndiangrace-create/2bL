// Isolated final-submission hold feature. Explicit environment + exact formal DB readiness. No implicit auto-enable.
import {productionAttested,isSigningFixture} from './production-signing-policy.mjs';
export const HOLD_SESSION='SES_46f5567c897d42a181d6',HOLD_TENANT='tuibile';
export const coserSubmissionHoldRequested=env=>env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY==='true';
export async function coserSubmissionHoldReady(env,dbRpc){
 if(env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||typeof dbRpc!=='function')return false;
 try{const v=await dbRpc(env,'bl_agreement_candidate_submission_hold_readiness',{p_t:HOLD_TENANT,p_s:HOLD_SESSION});return v?.ready===true&&v.tenant===HOLD_TENANT&&v.sessionId===HOLD_SESSION&&v.kind==='coser';}catch{return false;}
}
export function validSubmissionProjection(v,{owner=false}={}){
 if(v?.ok!==true)return false;
 if(v.submissionState==='legacy')return v.agreementSigningPending===false&&v.agreementSigningComplete===false;
 if(!['awaiting-signatures','awaiting-paper-review','finalized','cancelled'].includes(v.submissionState)||v.agreementSigningPending!==(['awaiting-signatures','awaiting-paper-review'].includes(v.submissionState))||v.agreementSigningComplete!==(v.submissionState==='finalized'&&v.registrationAgreementConsentAccepted!==true)||
 !['coser','ordinary','bundle'].includes(v.submissionKind)||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v.submissionGroupId??''))||![v.requiredCount,v.confirmedCount,v.remainingCount,v.paperPendingCount].every(x=>Number.isInteger(x)&&x>=0&&x<=40)||v.requiredCount<1||v.confirmedCount+v.remainingCount!==v.requiredCount||v.paperPendingCount>v.confirmedCount)return false;
 if(v.submissionState==='finalized'&&(v.remainingCount!==0||v.paperPendingCount!==0))return false;
 if(owner&&!['unsigned','ready-to-finalize','confirmed'].includes(v.ownState))return false;
 return true;
}

export function projectHeldSubmission(v){const x={ok:true,...v};if(!validSubmissionProjection(x))return {};const out={submissionState:x.submissionState,agreementSigningPending:x.agreementSigningPending,agreementSigningComplete:x.agreementSigningComplete,...(x.registrationAgreementConsentAccepted===true?{registrationAgreementConsentAccepted:true}: {})};if(x.submissionState!=='legacy')Object.assign(out,{submissionKind:x.submissionKind,submissionGroupId:x.submissionGroupId,requiredCount:x.requiredCount,confirmedCount:x.confirmedCount,remainingCount:x.remainingCount,paperPendingCount:x.paperPendingCount});return out;}

export function projectOwnedSubmission(v){if(!validSubmissionProjection(v,{owner:true}))return {};const out=projectHeldSubmission(v);if(v.submissionState!=='legacy'){out.ownState=v.ownState;if(v.pendingCheckboxConsentConfirmed===true)out.pendingCheckboxConsentConfirmed=true;out.ownCompletionBasis=['signer-final','organizer-physical-paper'].includes(v.ownCompletionBasis)?v.ownCompletionBasis:null;}return out;}

export const nativeSubmissionHoldRequested=(env,k)=>k==='ordinary'?env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_NATIVE_READY==='true':false;
export async function nativeSubmissionHoldReady(env,dbRpc,k){if(env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||!['ordinary','bundle'].includes(k)||typeof dbRpc!=='function')return false;try{const v=await dbRpc(env,'bl_agreement_candidate_native_hold_readiness',{p_t:HOLD_TENANT,p_kind:k});return v?.ready===true&&v.tenant===HOLD_TENANT&&v.kind===k;}catch{return false;}}
export const isHeldSubmission=v=>validSubmissionProjection(v)&&v.submissionState!=='legacy';


export const nativeBundleCheckboxRequested=env=>env?.AGREEMENT_SIGNING_BUNDLE_CHECKBOX_READY==='true';
export async function nativeBundleCheckboxReady(env,dbRpc){if(env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||!nativeBundleCheckboxRequested(env)||typeof dbRpc!=='function')return false;try{const v=await dbRpc(env,'bl_agreement_candidate_bundle_checkbox_readiness',{p_t:HOLD_TENANT});return v?.ready===true&&v.tenant===HOLD_TENANT&&v.kind==='bundle-checkbox';}catch{return false;}}

// Temporarily pause only NEW handwritten-signature creation. Historical scopes/proof/OTP/read/finalization remain available.
export const nativeNewCheckboxRequested=env=>env?.AGREEMENT_SIGNING_NEW_CHECKBOX_READY==='true';
export const coserNewCheckboxRequested=nativeNewCheckboxRequested;
export async function newRegistrationCheckboxReady(env,dbRpc){if(env?.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||!nativeNewCheckboxRequested(env)||typeof dbRpc!=='function')return false;try{const v=await dbRpc(env,'bl_agreement_candidate_checkbox_pause_readiness',{p_t:HOLD_TENANT});return v?.ready===true&&v.tenant===HOLD_TENANT&&v.kind==='new-registration-checkbox';}catch{return false;}}

export async function existingCheckboxReady(env,dbRpc){if(!await newRegistrationCheckboxReady(env,dbRpc))return false;try{const v=await dbRpc(env,'bl_agreement_candidate_checkbox_pause_readiness',{p_t:HOLD_TENANT});return v?.ready===true&&v.existingReady===true&&v.tenant===HOLD_TENANT&&v.kind==='new-registration-checkbox';}catch{return false;}}
