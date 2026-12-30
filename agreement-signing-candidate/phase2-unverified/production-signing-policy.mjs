// Server-internal, fail-closed production readiness. No credentials are generated here.
const FORMAL_DB='https://douhmxipedgpfbvfynbq.supabase.co',TENANT='tuibile',REVISION='2bl-signing-production-v1-20261231';
const ATTEST=Symbol('private internal signing attestation'),FAIL=Symbol('private internal signing failure'),attested=new WeakMap(),failed=new WeakSet(),HEX=/^[a-f0-9]{64}$/i;
const keys=['AGREEMENT_SIGNING_IDENTITY_KEY','AGREEMENT_SIGNING_OTP_KEY','AGREEMENT_SIGNING_INVITE_KEY','AGREEMENT_SIGNING_MAIL_KEY','AGREEMENT_SIGNING_OTP_OUTBOX_KEY'];
const validMail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(x)&&!x.toLowerCase().endsWith('.invalid');
const configuredSender=x=>typeof x==='string'&&x.length<=320&&!/[\r\n]/.test(x)&&(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x)||/^[^<>]+ <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/.test(x));
const fixtureAddress=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[a-z0-9.-]+\.invalid$/i.test(x);
export function isSigningFixture(env){return env?.AGREEMENT_SIGNING_MODE==='isolated-staging'&&env.AGREEMENT_SIGNING_TEST_ONLY===true&&env.SUPABASE_URL===env.AGREEMENT_SIGNING_STAGING_DB&&/^(https:\/\/[a-z0-9.-]+\.invalid|http:\/\/127\.0\.0\.1:\d+)$/i.test(env.SUPABASE_URL??'');}
export function productionRequested(env){return env?.AGREEMENT_SIGNING_PRODUCTION_READY==='true';}
export function validProductionConfig(env){
 if(!productionRequested(env)||env.AGREEMENT_SIGNING_MODE!=='production-reviewed-v1'||env.AGREEMENT_SIGNING_TEST_ONLY===true||env.AGREEMENT_SIGNING_STAGING_DB||env.SUPABASE_URL!==FORMAL_DB||env.AGREEMENT_SIGNING_MAIL_MODE!=='provider-idempotent'||env.AGREEMENT_SIGNING_SCHEMA_REVISION!==REVISION||env.AGREEMENT_TEMPLATE_V2_ENABLED!=='true'||env.AGREEMENT_SIGNING_OUTBOX_SCHEDULER_READY!=='true'||env.AGREEMENT_SIGNING_OUTBOX_CRON!=='* * * * *'||!env.RESEND_KEY||!env.SUPABASE_SERVICE_ROLE_KEY)return false;
 if(!keys.every(k=>typeof env[k]==='string'&&HEX.test(env[k])&&new Set(env[k].toLowerCase()).size>=8)||new Set(keys.map(k=>env[k].toLowerCase())).size!==keys.length)return false;
 if(!['AGREEMENT_SIGNING_MAIL_KEY_ID','AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID'].every(k=>typeof env[k]==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(env[k]))||env.AGREEMENT_SIGNING_MAIL_KEY_ID===env.AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID)return false;
 if(env.AGREEMENT_SIGNING_FRONTEND_URL!=='https://2b-love.com/'||!configuredSender(env.AGREEMENT_SIGNING_MAIL_FROM)||!validMail(env.AGREEMENT_SIGNING_MAIL_REPLY_TO))return false;
 return true;
}
export function productionAttested(env){const token=env?.[ATTEST];return !!token&&typeof token==='object'&&(attested.get(token)??0)>Date.now()&&validProductionConfig(env);}
export function failedProductionRequestEnv(env){const copy={...env},token={};delete copy[ATTEST];failed.add(token);Object.defineProperty(copy,FAIL,{value:token,enumerable:true});return copy;}
export const productionAttemptFailed=env=>!!env?.[FAIL]&&failed.has(env[FAIL]);
export const signingRuntimeEnabled=env=>isSigningFixture(env)||productionAttested(env);
export const signingAddressAllowed=(env,address)=>productionAttested(env)?validMail(address):isSigningFixture(env)&&fixtureAddress(address);
export const signingMailMode=env=>productionAttested(env)?'provider-idempotent':isSigningFixture(env)?'synthetic-idempotent':null;
export const productionOrigin=x=>x==='https://2b-love.com';
// A fresh, per-request cloned env is required. No public payload can mark a production env.
export const RETAINED_CRON_PATTERNS=Object.freeze(['* * * * *','0 1 * * *','0 2 * * *']);
export function exactCronReview(build){return Array.isArray(build?.retainedCronPatterns)&&JSON.stringify([...build.retainedCronPatterns].sort())===JSON.stringify(RETAINED_CRON_PATTERNS);}
export async function prepareProductionSigningEnv(env,{build,dbRpc,getTenantCtx}){
 if(!validProductionConfig(env)||!exactCronReview(build)||build?.reviewedProduction!==true||build?.productionSchemaRevision!==REVISION||typeof dbRpc!=='function'||typeof getTenantCtx!=='function')return null;
 try{
  const check=await dbRpc(env,'bl_agreement_candidate_production_readiness',{p_tenant:TENANT,p_revision:REVISION});
  if(check?.ready!==true||check.tenant!==TENANT||check.revision!==REVISION)return null;
  const tc=await getTenantCtx(env,TENANT);
  if(!tc||env.AGREEMENT_SIGNING_MAIL_FROM!==(tc.emailFrom||env.MAIL_FROM)||env.AGREEMENT_SIGNING_MAIL_REPLY_TO!==(tc.emailReplyTo||env.MAIL_REPLY_TO))return null;
  const scoped={...env},token={};delete scoped[FAIL];attested.set(token,Date.now()+120000);Object.defineProperty(scoped,ATTEST,{value:token,enumerable:true,configurable:true});return scoped;
 }catch{return null}
}
export const PRODUCTION_SIGNING_TENANT=TENANT, PRODUCTION_SIGNING_REVISION=REVISION;
