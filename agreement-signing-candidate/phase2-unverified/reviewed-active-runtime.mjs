// Runtime bridge for private reviewed source composition. No real provider or production activation.
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {createProductionSigningCandidate} from './production-signing-runtime.mjs';
import {createStrictActiveCandidate,isolatedActiveEnvironment} from './strict-active-overlay.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
import {makeActiveDateRoster,makeCoserDateEligibleLoader} from './active-roster-compat.mjs';
import {claimPartnerLink} from './invite.mjs';
import {makeDatedRosterNameLoader} from './coser-roster-name.mjs';
import {receiveCoserSigningHook} from './coser-receive-hook.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
export const BL_PRIVATE_ROSTER=Symbol('private signing roster pairs');
const fixtureMail=x=>typeof x==='string'&&/^[^\s@]+@[a-z0-9.-]+\.invalid$/i.test(x);
const fixtureOrigin=x=>typeof x==='string'&&/^(https:\/\/[a-z0-9.-]+\.invalid|http:\/\/127\.0\.0\.1:\d+)$/i.test(x);
const isCoser=(_env,o)=>o.tenant==='tuibile'&&o.sessionId==='SES_46f5567c897d42a181d6';
function reviewed(build){return build?.beforeSha===KNOWN_ACTIVE_SHA256&&build?.activeVersion===KNOWN_ACTIVE_VERSION&&
 /^[a-f0-9]{64}$/.test(build?.candidateSha??'')&&build.candidateSha===build.reviewedCandidateSha;}
export function makeReviewedActiveRuntime(base,original,build){
 const {dbRpc,dbGet,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,hOnsiteRegs,vendorEmailSendProvider,getTenantCtx}=original;
 if([dbRpc,dbGet,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,hOnsiteRegs].some(x=>typeof x!=='function'))
  throw Error('Reviewed native dependencies unavailable');
 const policy=build?.policy??{};
 const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 const loadActivityDates=async(env,o)=>{if(isCoser(env,o)&&env.COSER_NATIVE_ATTENDANCE_READY!=='true')return [];const rows=await dbGet(env,'sessions',`tenant_id=eq.${encodeURIComponent(o.tenant)}&id=eq.${encodeURIComponent(o.sessionId)}&select=id,tenant_id,dates_json`);if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==o.sessionId||rows[0].tenant_id!==o.tenant)return [];let raw=rows[0].dates_json;if(typeof raw==='string'){try{raw=JSON.parse(raw)}catch{return [];}}if(!Array.isArray(raw)||raw.length>31)return [];const days=raw.map(d=>typeof d==='string'?d:d?.date);return days.every(validDate)&&new Set(days).size===days.length?days.sort():[];};
 const allowDocumentExport=async(env,auth,s)=>['platform_super_admin','organizer_owner'].includes(auth?.role)&&auth.capabilities?.canManageRegistrations===true&&(!policy.allowDocumentExport||await policy.allowDocumentExport(env,auth,s));
 const allowOnsiteRoster=async(env,auth,s,d)=>auth?.capabilities?.canManageOnsite===true&&(!policy.allowOnsiteRoster||await policy.allowOnsiteRoster(env,auth,s,d));
 const loadDateRoster=makeActiveDateRoster({isCoserSession:isCoser,
  readNativeEligibleDay:async(env,o)=>{
   if(!o.staffRequest?.email||!o.staffRequest?.token)return null;
   const x=await hOnsiteRegs(env,{_tenantId:o.tenant,sessionId:o.sessionId,activityDate:o.activityDate,
    email:o.staffRequest.email,token:o.staffRequest.token,[BL_PRIVATE_ROSTER]:true});
   return x?.activityDate===o.activityDate&&Array.isArray(x.rows)?x.rows:null;
  },
  readCoserEligibleDay:makeCoserDateEligibleLoader({dbRpc,readApprovedLabels:policy.readApprovedLabels??makeDatedRosterNameLoader({dbRpc})}),
  readState:(env,o)=>dbRpc(env,'bl_agreement_candidate_roster_states',{t:o.tenant,s:o.sessionId,ids:o.ids})
 });
 const deps={dbRpc,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,loadDateRoster,claimPartnerInvite:claimPartnerLink,
  assertStagingDatabase:async env=>isolatedActiveEnvironment(env)&&typeof policy.assertStagingDatabase==='function'&&await policy.assertStagingDatabase(env)===true,
  allowedOrigin:o=>fixtureOrigin(o)&&typeof policy.allowedOrigin==='function'&&policy.allowedOrigin(o)===true,
  assertSession:async(env,t,s)=>{const rows=await dbGet(env,'sessions',`tenant_id=eq.${encodeURIComponent(t)}&id=eq.${encodeURIComponent(s)}&select=id,tenant_id`);return Array.isArray(rows)&&rows.length===1&&rows[0].id===s&&rows[0].tenant_id===t;},
  // No guessed role mapping: missing reviewed policy means closed, old base routes unaffected.
  allowDocumentExport,allowOnsiteRoster,loadActivityDates,
  syntheticDelivery:policy.syntheticDelivery===true,
  deliverCode:policy.syntheticDelivery===true&&typeof policy.deliverCode==='function'?async(env,addr,code,meta)=>{
   if(!isolatedActiveEnvironment(env)||!fixtureMail(addr))return false;return policy.deliverCode(env,addr,code,meta);
  }:undefined};
 if(build?.fixturePreview===true){
  // Explicit previous-candidate preview: never claims verified active bytes.
  return wrapAgreementSigning(base,{...deps,
   verifyMemberSessionToken:async(...a)=>{const x=await verifyMemberSessionToken(...a);return fixtureMail(x?.email)?x:null;},
   loadFreshAdminAuthorization:async(...a)=>{const x=await loadFreshAdminAuthorization(...a);return fixtureMail(x?.email)?x:null;}});
 }
 if(!reviewed(build)||(build.reviewedCoserBridge!==true&&build.reviewedNativeOnly!==true))throw Error('Active isolated overlay reviewed route-specific artifact required');
 if(build?.reviewedProduction===true)return createProductionSigningCandidate(base,deps,build,{vendorEmailSendProvider,getTenantCtx});
 return createStrictActiveCandidate(base,deps,build);
}
/* Inserted only at observed nativeTeamOnceBindings's returned dependency object.
 * Actual Coser adapter chooses the original path before invoking this callback.
 */
export function makeReviewedCoserReceive(env,{dbRpc,verifyMemberSessionToken,readPublicSettings,build}){
 return async q=>{
  if(!isolatedActiveEnvironment(env)||env.AGREEMENT_SIGNING_MAIL_MODE!=='synthetic-idempotent')return undefined;
  if(!(reviewed(build)||build?.fixturePreview===true)||build?.reviewedCoserBridge!==true)throw Error('Unreviewed Coser receive bridge');
  if(!q||!['team-once','receive'].includes(q.selected))throw Error('Unknown original receipt path');
  const b=q.binding;
  // Mirrors reviewed prior active pricing binding: paid solo/duo goes through priced RPC,
  // wire otherwise. Never call core directly; current source anchor must confirm this.
  const activeRpc=q.selected==='team-once'&&(b?.entries?.duo||b?.entries?.solo)&&env.COSER_PRICING_READY==='true'?'coser_priced_receive':'coser_wire_team_once_submit';
  return receiveCoserSigningHook(env,{binding:b,reviewed:q.reviewed,memberToken:q.memberToken,readPublicSettings,verifyMemberSessionToken:async(...args)=>{const x=await verifyMemberSessionToken(...args);return fixtureMail(x?.email)?x:null;},
   dbRpc,disclosure:signingDisclosure,sourceReceiptVerified:async()=>true,activeRpc});
 };
}
