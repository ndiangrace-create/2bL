import {expandHeldReleaseConfig} from './held-release-config.mjs';
import {deliverNextFinalSubmissionNotice} from './final-submission-notice.mjs';
import {coserSubmissionHoldRequested,coserSubmissionHoldReady,nativeSubmissionHoldRequested,nativeSubmissionHoldReady,nativeBundleCheckboxRequested,nativeBundleCheckboxReady,nativeNewCheckboxRequested,newRegistrationCheckboxReady,existingCheckboxReady} from './final-submission-hold-policy.mjs';
// Production-capable wrapper. Exact-reviewed build and database readiness required; no live credentials or deployment here.
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {createStrictActiveCandidate} from './strict-active-overlay.mjs';
import {prepareProductionSigningEnv,failedProductionRequestEnv,productionRequested,productionAttested,productionOrigin,isSigningFixture,exactCronReview,RETAINED_CRON_PATTERNS,PRODUCTION_SIGNING_REVISION,PRODUCTION_SIGNING_TENANT as T,signingAddressAllowed} from './production-signing-policy.mjs';
import {prepareDurableOtp,makeExistingSigningProvider,deliverNextOtp} from './production-signing-mail.mjs';
import {deliverNextPartnerInvitation} from './invite-outbox.mjs';
const COSER='SES_46f5567c897d42a181d6',CRON='* * * * *';
export function createProductionSigningCandidate(base,deps,build,{vendorEmailSendProvider,getTenantCtx}){
 if(!exactCronReview(build)||build?.reviewedProduction!==true||build.productionSchemaRevision!==PRODUCTION_SIGNING_REVISION||typeof vendorEmailSendProvider!=='function'||typeof getTenantCtx!=='function')throw Error('Reviewed production signing dependencies unavailable');
 const fixture=createStrictActiveCandidate(base,deps,build),dbRpc=deps.dbRpc;
 const attest=env=>prepareProductionSigningEnv(env,{build,dbRpc,getTenantCtx});
 const drain=async(env,{otp=1,invite=0}={})=>{
  if(!productionAttested(env))return;
  const provider=makeExistingSigningProvider(env,{vendorEmailSendProvider,authorizeDelivery:async e=>!!await attest(e)});if(!provider)return;
  // Each lease is independently guarded by SQL SKIP LOCKED and provider idempotency. No logging recipient, URL or code.
  await Promise.allSettled([...Array.from({length:otp},()=>deliverNextOtp(env,{dbRpc,provider})),...Array.from({length:invite},()=>deliverNextPartnerInvitation(env,{dbRpc,provider,tenant:T,sessionId:COSER}))]);
 };
 const drainFinal=async env=>{if(!productionAttested(env)||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||typeof deps.renderFinalSubmissionNotice!=='function')return;await Promise.allSettled([deliverNextFinalSubmissionNotice(env,{dbRpc,renderNotice:deps.renderFinalSubmissionNotice,vendorEmailSendProvider,authorizeDelivery:async e=>!!await attest(e)})]);};
 const launchFinal=(env,ctx)=>{try{if(typeof ctx?.waitUntil==='function')ctx.waitUntil(drainFinal(env));}catch{}};
 const launch=(env,ctx,options)=>{try{if(typeof ctx?.waitUntil==='function')ctx.waitUntil(drain(env,options).catch(()=>{}));}catch{/* durable recovery is scheduled */}};
 const core=wrapAgreementSigning(base,{...deps,
  allowedOrigin:(o,e)=>productionRequested(e)?productionOrigin(o):deps.allowedOrigin(o,e),
  verifyMemberSessionToken:async(env,...args)=>{const x=await deps.verifyMemberSessionToken(env,...args);return signingAddressAllowed(env,x?.email)?x:null},
  loadFreshAdminAuthorization:async(env,...args)=>{const x=await deps.loadFreshAdminAuthorization(env,...args);return signingAddressAllowed(env,x?.email)?x:null},
  queueChallenge:async(env,{scope,actor,challengeId,code,address,args})=>{
   const d=await prepareDurableOtp(env,{scope,actor,challengeId,code,address});
   return dbRpc(env,'bl_agreement_candidate_challenge_start_queued',{...args,p_tenant:d.tenant,p_session:d.sessionId,p_envelope:d.envelope});
  },
  afterQueue:(env,ctx)=>launch(env,ctx,{otp:1})
 });
 const capability=(req,enabled,status=200,hold=false,holdUnavailable=false,native=false,bundle=false,checkbox=false,existingCheckbox=false)=>new Response(JSON.stringify(status===200?{ok:true,agreementSigningMineEnabled:enabled,agreementSigningNativeEnabled:enabled,agreementSigningNativeBundleEnabled:enabled,agreementSigningSubmissionHoldCoserEnabled:hold,agreementSigningSubmissionHoldNativeEnabled:native,agreementSigningSubmissionHoldBundleEnabled:false,agreementSigningBundleCheckboxEnabled:bundle,agreementSigningNativeCheckboxEnabled:checkbox,agreementSigningCoserCheckboxEnabled:checkbox,agreementSigningExistingCheckboxEnabled:existingCheckbox,agreementSigningSubmissionHoldCoserUnavailable:holdUnavailable}:{ok:false,code:'unavailable'}),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','access-control-allow-origin':'https://2b-love.com','vary':'Origin'}});
 return {...base,async fetch(req,env,ctx){
  const heldConfig=expandHeldReleaseConfig(env);env=heldConfig.env;
  // Public booleans only. Production-ready is not inferred from config alone, cached state or caller flags.
  if(new URL(req.url).searchParams.get('action')==='agreementSigningCapabilities'){
   const u=new URL(req.url),o=req.headers.get('origin');
   if(req.method!=='GET'||o!=='https://2b-love.com'||u.searchParams.getAll('tenant').length!==1||u.searchParams.get('tenant')!==T)return capability(req,false,400);
   if(!heldConfig.valid)return capability(req,false,503);
   if(isSigningFixture(env)){const pause=nativeNewCheckboxRequested(env);if(pause&&!await newRegistrationCheckboxReady(env,dbRpc))return capability(req,false,503);const asked=!pause&&coserSubmissionHoldRequested(env),hold=asked&&await coserSubmissionHoldReady(env,dbRpc);return capability(req,true,200,hold,asked&&!hold,!pause&&nativeSubmissionHoldRequested(env,'ordinary')&&await nativeSubmissionHoldReady(env,dbRpc,'ordinary'),nativeBundleCheckboxRequested(env)&&await nativeBundleCheckboxReady(env,dbRpc),pause,pause&&await existingCheckboxReady(env,dbRpc));}
   if(!productionRequested(env))return capability(req,false);
   const scoped=await attest(env);
   if(!scoped)return capability(req,false,503);const pause=nativeNewCheckboxRequested(scoped);if(pause&&!await newRegistrationCheckboxReady(scoped,dbRpc))return capability(req,false,503);const asked=!pause&&coserSubmissionHoldRequested(scoped),hold=asked&&await coserSubmissionHoldReady(scoped,dbRpc);return capability(req,true,200,hold,asked&&!hold,!pause&&nativeSubmissionHoldRequested(scoped,'ordinary')&&await nativeSubmissionHoldReady(scoped,dbRpc,'ordinary'),nativeBundleCheckboxRequested(scoped)&&await nativeBundleCheckboxReady(scoped,dbRpc),pause,pause&&await existingCheckboxReady(scoped,dbRpc));
  }
  if(isSigningFixture(env))return fixture.fetch(req,env,ctx);
  if(!productionRequested(env))return core.fetch(req,env,ctx);
  const scoped=await attest(env);
  if(!scoped)return core.fetch(req,failedProductionRequestEnv(env),ctx);
  const res=await core.fetch(req,scoped,ctx);
  // Canonical invite is queued atomically by receipt transaction; recovery also covers browser disconnect.
  const action=new URL(req.url).searchParams.get('action');
  if(action==='registerCoserEvent'&&res?.ok)launch(scoped,ctx,{otp:0,invite:1});
  if((action==='agreementSigningFinalizeRegistration'||action==='agreementSigningVerifySubmissionPaper'||action==='agreementSigningConfirmExistingCheckbox')&&res?.ok)launchFinal(scoped,ctx);
  return res;
 },async scheduled(controller,env,ctx){
  env=expandHeldReleaseConfig(env).env;
  // Preserve each verified existing cadence; never run existing social scheduler on unreviewed extra trigger.
  if(!RETAINED_CRON_PATTERNS.includes(controller?.cron))return;
  let originalError;
  try{if(typeof base.scheduled==='function')await base.scheduled(controller,env,ctx);}catch(e){originalError=e;}
  if(productionRequested(env)&&env.AGREEMENT_SIGNING_OUTBOX_CRON===CRON&&controller?.cron===CRON){
   const scoped=await attest(env);
   if(scoped){const job=Promise.allSettled([drain(scoped,{otp:5,invite:2}),drainFinal(scoped)]);if(typeof ctx?.waitUntil==='function')ctx.waitUntil(job);else await job;}
  }
  if(originalError)throw originalError;
 }};
}

