// Candidate only. Use the existing Worker's verification functions; never accept a browser-supplied role or member ID.
import {CONTEST_SESSION} from './duo-contract.mjs';
export const TENANT='tuibile';
export const inScope=s=>s?.tenant===TENANT&&s?.sessionId===CONTEST_SESSION;
const id=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=160;
const cap={
 'manage-session':'canManageSessions',
 'configure-coser':'canManageTenantSettings',
 'review-registrations':'canManageRegistrations',
 'onsite-checkin':'canManageOnsite',
 'audit-duo-proofs':'canManageTenantSettings'
};
export function bindExisting2BL(env,{verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession}){
 if([verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession].some(fn=>typeof fn!=='function'))throw Error('Missing existing authorization functions');
 return {
  async applicant(identity,scope){
   if(!inScope(scope)||!idToken(identity?.memberToken))return null;
   const verified=await verifyMemberSessionToken(env,TENANT,identity.memberToken);
   const signed=verified?.payload?.member_id, member=verified?.member;
   if(verified?.payload?.tenant_id!==TENANT||verified?.payload?.type!=='member'||member?.tenant_id!==TENANT||!id(signed)||member?.member_id!==signed)return null;
   return {tenant:TENANT,memberId:signed};
  },
  async authorizeStaff(identity,scope){
   const capability=Object.hasOwn(cap,scope?.permission)?cap[scope.permission]:null;
   if(!inScope(scope)||!capability||!idToken(identity?.token)||typeof identity?.email!=='string'||!identity.email.trim())return null;
   const auth=await loadFreshAdminAuthorization(env,identity.email,identity.token,TENANT);
   if(!auth||auth.tenantId!==TENANT||!id(auth.staffId)||!_authAllowsSession(auth,scope.sessionId))return null;
   if(scope.permission==='configure-coser'&&!['platform_super_admin','organizer_owner'].includes(auth.role))return null;
   // Keep single-session coordinator access to check-in or authorized review; no new sensitive proof access.
   if(auth.role==='session_coordinator'){
    if(!Array.isArray(auth.allowedSessionIds)||!auth.allowedSessionIds.includes(scope.sessionId))return null;
    if(scope.permission!=='onsite-checkin'&&!(scope.permission==='review-registrations'&&auth.coordinatorCanReview===true))return null;
   }else if(auth.capabilities?.[capability]!==true)return null;
   return {tenant:TENANT,actorId:auth.staffId};
  }
 };
}
function idToken(x){return typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=8192;}
