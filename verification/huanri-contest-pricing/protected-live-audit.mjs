// Formal 2BL source preflight. Read-only and no source artifacts/logging.
// Promotion is intentionally absent; existing protected approvals still apply.
import {createHash} from 'node:crypto';
const W='2bl-v7', REPO='ndiangrace-create/2bL';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(x,m)=>{if(!x)throw Error(m)};
const tally=(s,x)=>s.split(x).length-1;
export async function auditActiveWorker({get,account,expectedPrefix}){
 check(/^[a-f0-9]{32}$/.test(account)&&/^[a-f0-9]{8}$/.test(expectedPrefix),'Invalid reviewed scope');
 const root='/accounts/'+account+'/workers';
 const active=async()=>{
  const {deployments}=await get(root+'/scripts/'+W+'/deployments');
  const last=deployments?.[0]; const list=last?.versions;
  check(last?.id&&list?.length===1&&Number(list[0].percentage)===100&&uuid.test(list[0].version_id),
   'Official single-version rollout required');
  return {deployment:last.id,version:list[0].version_id};
 };
 const prior=await active();
 check(prior.version.startsWith(expectedPrefix),'Current version differs from the one reviewed');
 const record=await get(root+'/workers/'+W);
 check(record?.name===W&&/^[a-zA-Z0-9_-]{1,90}$/.test(record.id??''),'Unexpected worker');
 const x=await get(root+'/workers/'+encodeURIComponent(record.id)+'/versions/'+prior.version+'?include=modules');
 check(x?.id===prior.version&&Array.isArray(x.modules)&&typeof x.main_module==='string','Wrong version metadata');
 const modules=x.modules;
 const main=modules.filter(m=>m.name===x.main_module);
 check(main.length===1&&main[0].content_type==='application/javascript+module','Missing original module');
 const raw=main[0].content_base64;
 check(typeof raw==='string'&&raw.length>0&&raw.length<=16*1024*1024,'Invalid module length');
 const bytes=Buffer.from(raw,'base64');
 check(bytes.toString('base64')===raw,'Invalid module encoding');
 const source=bytes.toString('utf8');
 const markers=Object.fromEntries([
   'coser_wire_team_once_submit','coser_organizer_settings_save','coser_wire_staff_roster',
   'function hConfirmPayment(', 'function hSubmitPayment(', 'coser_native_settings'
 ].map(w=>[w,tally(source,w)]));
 const later=await active();
 check(later.version===prior.version&&later.deployment===prior.deployment,'Active rollout changed during the audit');
 return {worker:W,version:prior.version,moduleCount:modules.length,entrySha256:createHash('sha256').update(bytes).digest('hex'),markers,writes:0};
}
export function auditInvocationAllowed(e) {
 return e.GITHUB_ACTIONS==='true'&&e.GITHUB_REPOSITORY===REPO&&e.GITHUB_REF==='refs/heads/main'&&
  e.GITHUB_EVENT_NAME==='workflow_dispatch';
}
async function main(){
 const e=process.env;
 check(auditInvocationAllowed(e),'This read-only check only runs in the protected main workflow');
 check(e.CLOUDFLARE_API_TOKEN&&/^[a-f0-9]{32}$/.test(e.CLOUDFLARE_ACCOUNT_ID??''),'Protected read access unavailable');
 const origin='https://api.cloudflare.com/client/v4';
 const allowed='/accounts/'+e.CLOUDFLARE_ACCOUNT_ID+'/workers/';
 const get=async route=>{
  check(route.startsWith(allowed)&&/^\/accounts\/[a-f0-9]{32}\/workers\/(?:scripts\/2bl-v7\/deployments|workers\/2bl-v7|workers\/[A-Za-z0-9_-]+\/versions\/[a-f0-9-]{36}\?include=modules)$/.test(route),
   'Unexpected read scope');
  const r=await fetch(origin+route,{method:'GET',redirect:'error',headers:{authorization:'Bearer '+e.CLOUDFLARE_API_TOKEN}});
  check(r.ok,'Cloudflare returned a read error');
  const data=await r.json();
  check(data.success===true&&data.result,'Unable to verify version');
  return data.result;
 };
 console.log(JSON.stringify(await auditActiveWorker({get,account:e.CLOUDFLARE_ACCOUNT_ID,expectedPrefix:e.EXPECTED_WORKER_PREFIX})));
}
if(import.meta.url.endsWith(process.argv[1]?.split('/').at(-1)??'never'))await main();
