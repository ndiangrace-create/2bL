import {HOLD_SESSION,HOLD_TENANT,coserSubmissionHoldReady,nativeSubmissionHoldReady,validSubmissionProjection,projectOwnedSubmission,existingCheckboxReady} from './final-submission-hold-policy.mjs';
import {productionAttested,signingAddressAllowed} from './production-signing-policy.mjs';
import {createAgreementSigningService,capacityConfirmed} from './service.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const ROLE=new Set(['registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer']);
const A=new Set(['agreementSigningRead','agreementSigningSubmit','agreementSigningChallengeStart','agreementSigningChallengeVerify','agreementSigningAdminAvailability','agreementSigningAdminExport','agreementSigningAdminIndividualExport','agreementSigningOnsiteRoster','agreementSigningInviteClaim','agreementSigningMine','agreementSigningSubmissionStatus','agreementSigningFinalizeRegistration','agreementSigningVerifySubmissionPaper','agreementSigningSubmissionAdminStatus','agreementSigningPendingCancelScope','agreementSigningCancelPendingSubmission','agreementSigningManualConsentStatus','agreementSigningConfirmExistingCheckbox']);
const fail=code=>({ok:false,code});
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function hmac(raw, parts){
 if(typeof raw!=='string'||!(/^[0-9a-f]{64}$/i.test(raw)))throw Error('signing key not configured');
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(raw.match(/../g),x=>parseInt(x,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(parts))));
}
export async function agreementSignerId(key,tenant,account,kind='member'){
 const bytes=(await hmac(key,['2BL-signing-signer/v1',tenant,kind,account.trim().normalize('NFKC').toLowerCase()])).slice(0,16);
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
 const s=hex(bytes);return s.slice(0,8)+'-'+s.slice(8,12)+'-'+s.slice(12,16)+'-'+s.slice(16,20)+'-'+s.slice(20);
}
const otp=()=>{let u;do{u=crypto.getRandomValues(new Uint32Array(1))[0];}while(u>=4294000000);return String(u%1000000).padStart(6,'0');};
async function boundedJson(req){
 if(!req.body)return null;const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,s='';
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>130000){await reader.cancel();return null;}s+=decoder.decode(x.value,{stream:true});}s+=decoder.decode();const p=JSON.parse(s);return p&&typeof p==='object'&&!Array.isArray(p)?p:null;}catch{return null;}
}
/*
 * Explicit candidate staged wrapper: NEVER enable against production URL. All access
 * policy adapters are injected and separately tested for actual deployed native /
 * Coser sources. Missing scope seeding and roster adapters leave those paths closed.
 * The production allowlist is deliberately absent; removal of staging guard needs review.
 */
export function wrapAgreementSigning(base,{dbRpc,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,
  assertStagingDatabase,assertSession,allowDocumentExport,allowOnsiteRoster,loadDateRoster,deliverCode,queueChallenge,afterQueue,allowedOrigin,claimPartnerInvite,loadActivityDates}){
 return {...base,async fetch(req,env,ctx){
  const action=new URL(req.url).searchParams.get('action');
  if(!A.has(action))return base.fetch(req,env,ctx);
  const origin=req.headers.get('origin');
  if(typeof allowedOrigin!=='function'||!origin||!allowedOrigin(origin,env))return json(fail('unavailable'),403);
  const cors=(data,status=200)=>{const response=json(data,status);response.headers.set('Access-Control-Allow-Origin',origin);response.headers.set('Vary','Origin');return response;};
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Vary':'Origin'}});
  if(req.method!=='POST'||!req.headers.get('content-type')?.startsWith('application/json'))return cors(fail('method-not-allowed'),405);
  const production=productionAttested(env);
  if((!production&&(env.AGREEMENT_SIGNING_MODE!=='isolated-staging'||typeof assertStagingDatabase!=='function'||!await assertStagingDatabase(env)))||!env.AGREEMENT_SIGNING_IDENTITY_KEY||!env.AGREEMENT_SIGNING_OTP_KEY)
    return cors(fail('unavailable'),503);
  const p=await boundedJson(req);
  if(!p||(p.action!==undefined&&p.action!==action)||typeof p.tenant!=='string'||!ID.test(p.tenant)||(production&&p.tenant!=='tuibile'))return cors(fail('invalid-request'),400);
  const rpc=(name,args)=>dbRpc(env,'bl_agreement_candidate_'+name,args);
  const canVerify=production?typeof queueChallenge==='function'&&typeof afterQueue==='function':typeof deliverCode==='function';
  let lastResolvedMember=null;
  async function member(q){
    if(typeof q.memberToken!=='string'||!q.memberToken||!ID.test(q.registrationId??''))return null;
    const role=q.role??'registrant';if(!ROLE.has(role))return null;
    const auth=await verifyMemberSessionToken(env,q.tenant,q.memberToken);
    if(!auth?.email||!auth.member||typeof auth.email!=='string'||!signingAddressAllowed(env,auth.email))return null;
    const actor={id:await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,q.tenant,auth.email)};
    const scope=await rpc('scope',{t:q.tenant,r:q.registrationId,k:role,a:actor.id});
    if(!scope?.enabled||scope.signerId!==actor.id||scope.tenant!==q.tenant||scope.registrationId!==q.registrationId||scope.role!==role||
      typeof assertSession!=='function'||!await assertSession(env,q.tenant,scope.sessionId))return null;
    const verification=await rpc('verification',{s:scope.id,a:actor.id,r:scope.agreement.revision});
    return lastResolvedMember={scope,actor,verification,verifiedDeliveryAddress:auth.email};
  }
  const groupReady=async(kind)=>kind==='coser'?coserSubmissionHoldReady(env,dbRpc):nativeSubmissionHoldReady(env,dbRpc,kind);
  async function heldMember(auth){if(!auth||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true')return {};const x=auth.scope,v=await rpc('submission_status',{t:x.tenant,s:x.sessionId,r:x.registrationId,k:x.role,a:auth.actor.id});if(!validSubmissionProjection(v,{owner:true}))throw Error('held scope status unavailable');return projectOwnedSubmission(v);}
  async function staff(q,kind){
    if(!ID.test(q.sessionId??'')||typeof q.email!=='string'||typeof q.token!=='string'||
      typeof assertSession!=='function')return null;
    const auth=await loadFreshAdminAuthorization(env,q.email,q.token,q.tenant);
    if(!auth||auth.tenantId!==q.tenant||!_authAllowsSession(auth,q.sessionId)||!await assertSession(env,q.tenant,q.sessionId))return null;
    const gate=kind==='document'?allowDocumentExport:kind==='roster'?allowOnsiteRoster:null;
    if(typeof gate!=='function'||!await gate(env,auth,q.sessionId,q.activityDate))return null;
    if(kind==='roster'&&q.activityDate!==undefined){if(typeof loadActivityDates!=='function')return null;const days=await loadActivityDates(env,{tenant:q.tenant,sessionId:q.sessionId});if(!Array.isArray(days)||!days.includes(q.activityDate))return null;}
    const actorId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,q.tenant,auth.email,'staff');
    return {actorId,tenant:q.tenant,sessionId:q.sessionId,activityDate:q.activityDate,
      canExportSignedAgreements:kind==='document',canPrintOnsiteRoster:kind==='roster'};
  }
  const store={find:s=>rpc('find',{s}),commit:p=>rpc('commit',{p}),
    pageExport:o=>rpc('export',{p_tenant:o.tenant,p_session_id:o.sessionId,p_actor:o.actorId,p_limit:o.limit,p_cursor:o.cursor,p_proof_ids:o.proofIds}),
    exportOne:o=>rpc('export_one',{p_tenant:o.tenant,p_session_id:o.sessionId,p_actor:o.actorId,p_registration_id:o.registrationId,p_role:o.role}),
    ...(typeof loadDateRoster==='function'?{pageRoster:o=>loadDateRoster(env,{...o,staffRequest:{email:p.email,token:p.token}})}:{})};
  const service=createAgreementSigningService({resolveMemberScope:member,resolveAdminScope:q=>staff(q,'document'),resolveRosterScope:q=>staff(q,'roster'),store});
  try{
   let out;
   if(action==='agreementSigningRead'){
    out=await service.read(p);
    if(out.ok){out.verificationAvailable=canVerify&&out.electronicAllowed!==false;Object.assign(out,await heldMember(lastResolvedMember));if(lastResolvedMember&&['awaiting-signatures','awaiting-paper-review'].includes(out.submissionState)&&await existingCheckboxReady(env,dbRpc)){const {scope,actor}=lastResolvedMember;const e=await rpc('existing_checkbox_status',{t:scope.tenant,s:scope.sessionId,r:scope.registrationId,k:scope.role,a:actor.id});if(e?.ok===true){if(e.allowed===true)out.pendingCheckboxConversionAllowed=true;if(e.confirmed===true)out.pendingCheckboxConsentConfirmed=true;}}}
   }else if(action==='agreementSigningSubmit'){const auth=await member(p);if(auth&&(await heldMember(auth)).submissionState==='cancelled')return cors(fail('submission-cancelled'),409);out=await service.submit(p);}
   else if(action==='agreementSigningConfirmExistingCheckbox'){
    const auth=await member(p);if(!auth||p.tenant!==HOLD_TENANT||auth.scope.sessionId!==p.sessionId||p.consentConfirmed!==true||p.revision!==auth.scope.agreement.revision||!await existingCheckboxReady(env,dbRpc))return cors(fail('unavailable'),403);
    const args={t:p.tenant,s:p.sessionId,r:auth.scope.registrationId,k:auth.scope.role,a:auth.actor.id};
    const eligible=await rpc('existing_checkbox_status',args);if(eligible?.ok!==true||eligible.allowed!==true)return cors(fail('unavailable'),403);
    out=await rpc('confirm_checkbox_existing',{...args,rev:p.revision,confirmed:true});
    if(out?.ok!==true||out.registrationAgreementConsentAccepted!==true||!validSubmissionProjection(out,{owner:true}))return cors(fail(out?.code==='mixed-bundle-conflict'?'mixed-bundle-conflict':'temporarily-unavailable'),out?.code==='mixed-bundle-conflict'?409:503);
   }
   else if(action==='agreementSigningSubmissionStatus'||action==='agreementSigningFinalizeRegistration'){
    const auth=await member(p);
    if(!auth||p.tenant!==HOLD_TENANT||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||auth.scope.sessionId!==p.sessionId)return cors(fail('unavailable'),403);
    const args={t:p.tenant,s:p.sessionId,r:auth.scope.registrationId,k:auth.scope.role,a:auth.actor.id};
    if(action==='agreementSigningFinalizeRegistration'){
      const prior=await rpc('submission_status',args);if(prior?.submissionState==='cancelled')return cors(fail('submission-cancelled'),409);if(p.revision!==auth.scope.agreement.revision||!validSubmissionProjection(prior,{owner:true})||!await groupReady(prior.submissionKind))return cors(fail('unavailable'),503);
      out=await rpc('finalize_submission',{...args,rev:p.revision});if(out?.ok===false&&out.code==='mixed-bundle-conflict')return cors(fail('mixed-bundle-conflict'),409);
    }else out=await rpc('submission_status',args);
    if(out?.ok&&!validSubmissionProjection(out,{owner:true}))return cors(fail('temporarily-unavailable'),503);
   }else if(action==='agreementSigningManualConsentStatus'){
    if(p.tenant!==HOLD_TENANT||env.AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY!=='true'||!ID.test(p.registrationId??'')||!ID.test(p.sessionId??'')||typeof p.email!=='string'||typeof p.token!=='string')return cors(fail('unavailable'),403);
    const a=await loadFreshAdminAuthorization(env,p.email,p.token,p.tenant);if(!a||a.tenantId!==p.tenant||a.capabilities?.canManageRegistrations!==true||!_authAllowsSession(a,p.sessionId)||!await assertSession(env,p.tenant,p.sessionId))return cors(fail('unavailable'),403);
    const v=await rpc('manual_consent_status',{t:p.tenant,s:p.sessionId,r:p.registrationId});
    if(v?.manualConsentConfirmed!==true)return cors({ok:true,manualConsentConfirmed:false});
    if(v.manualConsentSource!=='organizer-confirmed-applicant-consent'||typeof v.manualConsentConfirmedAt!=='string'||!Number.isFinite(Date.parse(v.manualConsentConfirmedAt))||typeof v.agreementVersion!=='string'||!/^[a-f0-9]{64}$/.test(v.agreementRevision??'')||v.agreementSigningComplete!==false)return cors(fail('temporarily-unavailable'),503);
    out={ok:true,manualConsentConfirmed:true,manualConsentSource:v.manualConsentSource,manualConsentConfirmedAt:v.manualConsentConfirmedAt,agreementVersion:v.agreementVersion,agreementRevision:v.agreementRevision,agreementSigningComplete:false};
   }else if(action==='agreementSigningPendingCancelScope'||action==='agreementSigningCancelPendingSubmission'){
    if(p.tenant!==HOLD_TENANT||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||env.AGREEMENT_SIGNING_SUBMISSION_CANCEL_READY!=='true'||!ID.test(p.registrationId??'')||!await staff(p,'document'))return cors(fail('unavailable'),403);
    const valid=v=>v?.ok===true&&UUID.test(v.groupId??'')&&Array.isArray(v.sessionIds)&&v.sessionIds.length>=1&&v.sessionIds.length<=60&&v.sessionIds.every(x=>ID.test(x))&&v.sessionIds.includes(p.sessionId)&&new Set(v.sessionIds).size===v.sessionIds.length&&v.sessionIds.every((x,i)=>i===0||v.sessionIds[i-1]<x)&&['memberCount','requiredCount','confirmedCount','signedCount'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0&&v[k]<=200)&&v.memberCount>=1&&v.requiredCount>=1&&v.confirmedCount<=v.requiredCount&&v.signedCount<=v.requiredCount&&['awaiting-signatures','awaiting-paper-review','finalized','cancelled'].includes(v.state)&&typeof v.canCancel==='boolean';
    const prior=await rpc('pending_cancel_scope',{p_t:p.tenant,p_s:p.sessionId,p_r:p.registrationId});
    if(!valid(prior))return cors(fail('unavailable'),403);
    let actor=null;for(const sessionId of prior.sessionIds){const a=await staff({...p,sessionId},'document');if(!a||actor&&actor!==a.actorId)return cors(fail('unavailable'),403);actor=a.actorId;}
    if(action==='agreementSigningPendingCancelScope'){out={ok:true,groupId:prior.groupId,sessionIds:prior.sessionIds,memberCount:prior.memberCount,requiredCount:prior.requiredCount,confirmedCount:prior.confirmedCount,signedCount:prior.signedCount,state:prior.state,canCancel:prior.canCancel};}
    else{
      if(p.confirm!==true||p.groupId!==prior.groupId||JSON.stringify(p.sessionIds)!==JSON.stringify(prior.sessionIds)||['memberCount','requiredCount','confirmedCount','signedCount'].some(k=>p[k]!==prior[k]))return cors(fail('stale'),409);
      if(!prior.canCancel&&prior.state!=='cancelled')return cors(fail('unavailable'),409);
      out=await rpc('cancel_pending_submission',{p_t:p.tenant,p_s:p.sessionId,p_r:p.registrationId,p_group:prior.groupId,p_sessions:prior.sessionIds,p_expected_members:p.memberCount,p_expected_scopes:p.requiredCount,p_expected_confirmed:p.confirmedCount,p_expected_signed:p.signedCount,p_actor:actor,p_confirm:true});
      if(out?.ok===false)return cors(fail(['disabled','stale','stale-signing-state','finalized','delivery-in-progress','not-pristine','finance-review-required','daily-seat-review-required','stall-review-required','capacity-review-required'].includes(out.code)?out.code:'unavailable'),409);
      if(!validSubmissionProjection(out)||out.submissionState!=='cancelled'||out.submissionGroupId!==prior.groupId||typeof out.alreadyCancelled!=='boolean')return cors(fail('temporarily-unavailable'),503);
    }
   }else if(action==='agreementSigningSubmissionAdminStatus'){
    if(p.tenant!==HOLD_TENANT||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||!ID.test(p.registrationId??'')||!await staff(p,'document'))return cors(fail('unavailable'),403);
    out=await rpc('submission_admin_status',{t:p.tenant,s:p.sessionId,r:p.registrationId});
    if(!validSubmissionProjection(out)||!Array.isArray(out.roles)||out.roles.length>6||out.roles.some(x=>!ROLE.has(x.role)||x.sessionId!==p.sessionId||x.registrationId!==p.registrationId||typeof x.signerLabel!=='string'||x.signerLabel.length>160||typeof x.revision!=='string'||!['signed','paper','unsigned'].includes(x.proofState)||typeof x.confirmed!=='boolean'||typeof x.paperVerified!=='boolean'||typeof x.canVerifyPaper!=='boolean')||!await staff(p,'document'))return cors(fail('unavailable'),403);
   }else if(action==='agreementSigningVerifySubmissionPaper'){
    if(p.tenant!==HOLD_TENANT||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||p.paperVerified!==true||!ID.test(p.registrationId??'')||!ROLE.has(p.role)||typeof p.expectedRevision!=='string'||!['paper','unsigned'].includes(p.expectedProofState))return cors(fail('unavailable'),403);
    const pre=await staff(p,'document');if(!pre)return cors(fail('unavailable'),403);const prior=await rpc('submission_admin_status',{t:p.tenant,s:p.sessionId,r:p.registrationId});if(prior?.submissionState==='cancelled')return cors(fail('submission-cancelled'),409);if(!validSubmissionProjection(prior)||!await groupReady(prior.submissionKind))return cors(fail('unavailable'),503);
    out=await rpc('verify_submission_paper',{t:p.tenant,s:p.sessionId,r:p.registrationId,k:p.role,admin_actor:pre.actorId,paper_verified:true,expected_revision:p.expectedRevision,expected_proof_state:p.expectedProofState});
    if(out?.ok===false&&out.code==='mixed-bundle-conflict')return cors(fail('mixed-bundle-conflict'),409);
    if(out?.ok&&(!validSubmissionProjection(out,{owner:true})||!await staff(p,'document')))return cors(fail('unavailable'),403);
   }
   else if(action==='agreementSigningAdminAvailability'){
    const [doc,roster]=await Promise.all([staff(p,'document'),staff(p,'roster')]);
    let activityDates=[];if(roster&&typeof loadActivityDates==='function'){const d=await loadActivityDates(env,{tenant:p.tenant,sessionId:p.sessionId});if(Array.isArray(d)&&d.length<=31&&d.every(x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x))&&new Set(d).size===d.length)activityDates=d;}
    out={ok:true,agreementSigningAdminExportAvailable:!production&&!!doc,agreementSigningAdminIndividualExportAvailable:!!doc,agreementSigningRosterAvailable:!!roster&&typeof loadDateRoster==='function'&&activityDates.length>0,agreementSigningSubmissionPaperReviewAvailable:!!doc&&(p.sessionId===HOLD_SESSION?await coserSubmissionHoldReady(env,dbRpc):await nativeSubmissionHoldReady(env,dbRpc,'ordinary')||await nativeSubmissionHoldReady(env,dbRpc,'bundle')),activityDates};
   }else if(action==='agreementSigningAdminExport')out=production?fail('unavailable'):await service.adminExport(p);
   else if(action==='agreementSigningAdminIndividualExport')out=await service.adminIndividualExport(p);
   else if(action==='agreementSigningOnsiteRoster')out=await service.onsiteRoster(p);
   else if(action==='agreementSigningMine'){
    if(typeof p.memberToken!=='string'||!p.memberToken||!ID.test(p.sessionId??'')||typeof assertSession!=='function'||!await assertSession(env,p.tenant,p.sessionId))return cors(fail('unavailable'),403);
    const auth=await verifyMemberSessionToken(env,p.tenant,p.memberToken);
    if(!auth?.member||typeof auth.email!=='string'||!auth.email)return cors(fail('unavailable'),403);
    const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,p.tenant,auth.email);
    const mine=await rpc('mine',{t:p.tenant,s:p.sessionId,a:actor});
    if(!mine||typeof mine.complete!=='boolean'||!Array.isArray(mine.records)||mine.records.length>100||
      mine.records.some(r=>!ID.test(r.registrationId??'')||r.agreementSigningAvailable!==true||!ROLE.has(r.agreementSigningRole)||!['signed','paper','unsigned'].includes(r.agreementSigningState)))return cors(fail('temporarily-unavailable'),503);
    let held=new Map();if(env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true'){const hs=await rpc('submission_mine_status',{t:p.tenant,s:p.sessionId,a:actor});if(!Array.isArray(hs)||hs.length>100)return cors(fail('temporarily-unavailable'),503);for(const x of hs){const key=x.registrationId+'__'+x.role;if(x.sessionId!==p.sessionId||!mine.records.some(r=>r.registrationId===x.registrationId&&r.agreementSigningRole===x.role)||held.has(key)||!validSubmissionProjection(x,{owner:true}))return cors(fail('temporarily-unavailable'),503);held.set(key,projectOwnedSubmission(x));}}
    out={ok:true,complete:mine.complete,records:mine.records.map(r=>({registrationId:r.registrationId,sessionId:p.sessionId,...(held.get(r.registrationId+'__'+r.agreementSigningRole)??{}),agreementSigningAvailable:true,agreementSigningRole:r.agreementSigningRole,agreementSigningState:r.agreementSigningState,electronicAllowed:r.electronicAllowed!==false,requiresGuardian:r.requiresGuardian===true,paperRequiredReason:['guardian','identity-unverified','shared-contact'].includes(r.paperRequiredReason)?r.paperRequiredReason:null}))};
   }else if(action==='agreementSigningInviteClaim'){
    if(typeof claimPartnerInvite!=='function')return cors(fail('unavailable'),503);
    const d=await claimPartnerInvite(env,p,{verifyMemberSessionToken,dbRpc});
    if(!d||d.agreementSigningAvailable!==true||!ID.test(d.registrationId??'')||!['duo-1','duo-2','talent','debut','photographer'].includes(d.agreementSigningRole))return cors(fail('unavailable'),403);
    const linked=await member({...p,registrationId:d.registrationId,role:d.agreementSigningRole});if(!linked)return cors(fail('unavailable'),403);
    out={ok:true,registrationId:d.registrationId,sessionId:linked.scope.sessionId,...await heldMember(linked),agreementSigningAvailable:true,agreementSigningRole:d.agreementSigningRole,electronicAllowed:d.electronicAllowed!==false,requiresGuardian:d.requiresGuardian===true,paperRequiredReason:d.paperRequiredReason??null};
   }
   else {
    if(!canVerify)return cors(fail('unavailable'),503);
    const auth=await member(p);if(!auth||p.revision!==auth.scope.agreement.revision)return cors(fail('unavailable'),403);
    const {scope,actor}=auth;
    if((await heldMember(auth)).submissionState==='cancelled')return cors(fail('submission-cancelled'),409);
    if(scope.electronicAllowed===false||scope.paperRequiredReason)return cors(fail('paper-required'),403);
    if(!capacityConfirmed(p))return cors(fail('capacity-declaration-required'),403);
    const c=action==='agreementSigningChallengeStart'?crypto.randomUUID():p.challengeId;
    const code=action==='agreementSigningChallengeStart'?otp():p.code;
    if(!UUID.test(c??'')||typeof code!=='string'||!/^\d{6}$/.test(code))return cors(fail('invalid-request'),400);
    const h=hex(await hmac(env.AGREEMENT_SIGNING_OTP_KEY,['2BL-signing-otp/v1',scope.id,actor.id,p.revision,c,code]));
    const args={s:scope.id,a:actor.id,r:p.revision,c,h};
    if(action==='agreementSigningChallengeStart'){
      if(production){
       if(await queueChallenge(env,{scope,actor,challengeId:c,code,address:auth.verifiedDeliveryAddress,args})!==true)return cors(fail('temporarily-unavailable'),429);
       // Challenge + encrypted delivery already committed. Scheduler retry durable; do not disclose OTP, address or queue payload.
       afterQueue(env,ctx);
      }else{
       if(await rpc('challenge_start',args)!==true)return cors(fail('temporarily-unavailable'),429);
       if(await deliverCode(env,auth.verifiedDeliveryAddress,code,{expiresMinutes:5})!==true)return cors(fail('temporarily-unavailable'),503);
      }
      out={ok:true,challengeId:c};
    }else {
      if(await (production?rpc('challenge_verify_queued',{...args,p_tenant:p.tenant}):rpc('challenge_verify',args))!==true)return cors(fail('verification-required'),403);
      out={ok:true,verificationId:c};
    }
   }
   return cors(out);
  }catch{return cors(fail('temporarily-unavailable'),503);}
 }};
}
