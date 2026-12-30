// Candidate-only active overlay guard. Does not alter any existing base Worker action or authorization.
// Actual source must be verified by protected read-only build before creating a reviewed candidate.
// This guard is not a production activation path. All new routes remain fixture-only.
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const HEX=/^[a-f0-9]{64}$/i;
const fixtureOrigin=x=>typeof x==='string'&&/^(https:\/\/[a-z0-9.-]+\.invalid|http:\/\/127\.0\.0\.1:\d+)$/i.test(x);
const syntheticAddress=x=>typeof x==='string'&&/^[^\s@]+@[a-z0-9.-]+\.invalid$/i.test(x)&&x.length<=254;
export function isolatedActiveEnvironment(env){
 const keys=[env?.AGREEMENT_SIGNING_IDENTITY_KEY,env?.AGREEMENT_SIGNING_OTP_KEY];
 return env?.AGREEMENT_SIGNING_MODE==='isolated-staging'&&env.AGREEMENT_SIGNING_TEST_ONLY===true&&
  typeof env.SUPABASE_URL==='string'&&env.SUPABASE_URL===env.AGREEMENT_SIGNING_STAGING_DB&&
  /^(https:\/\/[a-z0-9.-]+\.invalid|http:\/\/127\.0\.0\.1:\d+)$/i.test(env.SUPABASE_URL)&&
  keys.every(x=>typeof x==='string'&&HEX.test(x))&&new Set(keys.map(x=>x.toLowerCase())).size===keys.length;
}
export function createStrictActiveCandidate(base,deps,{beforeSha,activeVersion,candidateSha,reviewedCandidateSha}){
 // These are build inputs from verified byte/hash audit, not request parameters or runtime feature toggles.
 if(beforeSha!==KNOWN_ACTIVE_SHA256||activeVersion!==KNOWN_ACTIVE_VERSION||!HEX.test(candidateSha??'')||candidateSha!==reviewedCandidateSha)
  throw Error('Active candidate provenance or reviewed output mismatch');
 if(typeof base?.fetch!=='function'||typeof deps?.assertStagingDatabase!=='function'||
  typeof deps.verifyMemberSessionToken!=='function'||typeof deps.loadFreshAdminAuthorization!=='function'||typeof deps.allowedOrigin!=='function')
  throw Error('Existing verified dependency binding required');
 const originalGuard=deps.assertStagingDatabase;
 const member=deps.verifyMemberSessionToken,staff=deps.loadFreshAdminAuthorization,deliver=deps.deliverCode;
 return wrapAgreementSigning(base,{
  ...deps,
  allowedOrigin:(origin,env)=>fixtureOrigin(origin)&&deps.allowedOrigin(origin,env)===true,
  assertStagingDatabase:async env=>isolatedActiveEnvironment(env)&&await originalGuard(env)===true,
  // Session auth remains the original verified implementation. Only narrow fixture addresses for new routes.
  verifyMemberSessionToken:async(...args)=>{const auth=await member(...args);return syntheticAddress(auth?.email)?auth:null;},
  loadFreshAdminAuthorization:async(...args)=>{const auth=await staff(...args);return syntheticAddress(auth?.email)?auth:null;},
  // Explicit synthetic provider required; actual provider cannot be contacted by this candidate.
  deliverCode:deps.syntheticDelivery===true&&typeof deliver==='function'?async(env,address,code,meta)=>{
    if(!isolatedActiveEnvironment(env)||!syntheticAddress(address))return false;
    return deliver(env,address,code,meta);
  }:undefined
 });
}
