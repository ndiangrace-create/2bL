import { createHash } from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalSHA} from './canonical.mjs';
import { pathToFileURL } from 'node:url';
import { getVerifiedSource } from '../read-active-2bl.mjs';
const worker='2bl-v7',repo='ndiangrace-create/2bL';
const scope='SES_46f5567c897d42a181d6';
const lastReviewed='cef4e240-b23f-4ac1-826a-16bf0dd8306f';
const activeSha='0672eef19a1dc4a08f5f96b63d7fb7c309b0ffedc52db099d917d661bc8321d6';
const api='https://api.cloudflare.com/client/v4';
const live='https://2bl-v7.ndiangrace.workers.dev/';
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const knownFields=['cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const expectedExtras=[
 {name:'COSER_APPROVED_SESSION',text:scope,type:'plain_text'},
 {name:'COSER_NATIVE_MODE',text:'configured',type:'plain_text'}
];
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const equal=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const hash=x=>createHash('sha256').update(x).digest('hex');
const asBindings=v=>v.map(x=>['secret_text','secret_key'].includes(x.type)?{name:x.name,type:x.type}:x).sort((a,b)=>a.name.localeCompare(b.name));
const asModuleHashes=v=>v.map(m=>[m.name,m.content_type,hash(Buffer.from(m.content_base64,'base64'))]).sort((a,b)=>a[0].localeCompare(b[0]));
export function checkCandidate(before,after,{next,sha}){
 assert(before?.id===lastReviewed&&after?.id===next,'Version source mismatch');
 assert(Array.isArray(before.bindings)&&Array.isArray(after.bindings)&&before.bindings.length>0,'Missing settings evidence');
 assert(equal(asBindings(before.bindings.filter(b=>b.name.startsWith('COSER_'))),asBindings(expectedExtras)),'Unexpected closed baseline bindings');
 assert(equal(asBindings(after.bindings),asBindings(before.bindings)),'Unexpected candidate bindings');
 assert(knownFields.every(k=>equal(before[k],after[k])),'Candidate changed protected settings');
 assert(Array.isArray(before.modules)&&before.modules.length===after.modules?.length&&before.modules.length>0,'Module inventory changed');
 const a=asModuleHashes(before.modules),b=asModuleHashes(after.modules);
 assert(new Set(a.map(x=>x[0])).size===a.length&&new Set(b.map(x=>x[0])).size===b.length,'Multiple copies of a module');
 for(let i=0;i<a.length;i++){
  assert(a[i][0]===b[i][0]&&a[i][1]===b[i][1],'Module name or type changed');
  assert(b[i][0]===after.main_module?b[i][2]===sha:b[i][2]===a[i][2],'Candidate module digest differs');
 }
 assert(b.some(m=>m[0]===after.main_module&&m[1]==='application/javascript+module'),'Missing candidate entrypoint');
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function guardedPromotion({readTraffic,sendTraffic,smoke,pauseFor=pause,next}){
 const get=async()=>{const r=await readTraffic(),v=r?.versions;
  assert(uuid.test(r?.id||'')&&v?.length===1&&Number(v[0].percentage)===100,'Unknown deployment traffic');
  return {id:r.id,version:v[0].version_id};
 };
 const first=await get();
 assert(first.version===lastReviewed,'The reviewed rollback version no longer has all traffic');
 await smoke('before');
 assert(equal(first,await get()),'Traffic changed before activation; stopped');
 let dep;
 try{dep=await sendTraffic(next);}catch{throw Error('Activation response uncertain. Read live deployments before any retry.');}
 assert(uuid.test(dep?.id||''),'Activation result uncertain; inspect active traffic before further action');
 let seen=false;
 for(let i=0;i<6;i++){
  const now=await get();
  if(now.id===dep.id&&now.version===next){seen=true;break;}
  if(!equal(now,first))throw Error('Another deployment landed; do not automatically change traffic');
  await pauseFor(1600);
 }
 assert(seen,'New deployment not verified; inspect active traffic');
 try{
  for(let attempt=0;attempt<5;attempt++){
   try{await smoke('after');break;}catch(e){if(attempt===4)throw e;await pauseFor(2000);}
  }
 }catch{
  const now=await get();
  assert(now.version===next&&now.id===dep.id,'Health check failed but another deployment landed; do not auto-rollback');
  const undo=await sendTraffic(lastReviewed);
  for(let i=0;i<6;i++){
   const a=await get();
   if(a.version===lastReviewed&&a.id===undo?.id){
    await smoke('before');
    throw Error('Candidate health check failed; prior production version restored and ping verified');
   }
   if(a.version!==next||a.id!==dep.id)throw Error('Rollback result uncertain. Check production traffic before other actions.');
   await pauseFor(1600);
  }
  throw Error('Rollback requested but not verified; inspect active deployment');
 }
 assert(equal(await get(),{id:dep.id,version:next}),'Traffic changed after verification');
 return {rollbackVersion:lastReviewed,activeVersion:next,deploymentId:dep.id,publicIntake:false};
}
async function run(){
 const {GITHUB_REPOSITORY,GITHUB_ACTIONS,GITHUB_REF,GITHUB_EVENT_NAME,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,
 COSER_DEPLOY_CONFIRMATION,COSER_OPERATOR_VERSION,COSER_OPERATOR_SHA,RUNNER_TEMP}=process.env;
 assert(GITHUB_ACTIONS==='true'&&GITHUB_REPOSITORY===repo&&GITHUB_REF==='refs/heads/main'&&GITHUB_EVENT_NAME==='workflow_dispatch'&&COSER_DEPLOY_CONFIRMATION==='photographer-closed','Run through protected manual deployment only');
 const next=COSER_OPERATOR_VERSION;
 const sha=COSER_OPERATOR_SHA;
 assert(uuid.test(next??'')&&/^[a-f0-9]{64}$/.test(sha)&&next!==lastReviewed&&token&&/^[a-f0-9]{32}$/.test(account),'Candidate evidence or credential missing');
 const root='/accounts/'+account+'/workers',dep=root+'/scripts/'+worker+'/deployments';
 async function request(path,method='GET',data){
  assert(method==='GET'||method==='POST'&&path===dep&&[lastReviewed,next].includes(data?.versions?.[0]?.version_id)&&data.versions.length===1&&data.versions[0].percentage===100,'Unexpected production write');
  const res=await fetch(api+path,{method,redirect:'error',headers:{authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(25_000)});
  if(!res.ok)throw Error('Cloudflare '+method+' HTTP '+res.status);
  const b=await res.json();
  assert(b.success===true&&b.result,'Cloudflare response not successful');
  return b.result;
 }
 const get=x=>request(x);
 await getVerifiedSource({account,get,expectedVersion:lastReviewed,expectedDigest:activeSha});
 const w=await get(root+'/workers/'+worker);
 assert(w.name===worker&&/^[A-Za-z0-9_-]{1,90}$/.test(w.id||'')&&w.has_assets!==true,'Worker identity mismatch');
 const read=id=>get(root+'/workers/'+w.id+'/versions/'+id+'?include=modules,sourcemaps');
 const after=await read(next);
 checkCandidate(await read(lastReviewed),after,{next,sha});
 assert(RUNNER_TEMP,'Missing protected runner');
 const rebuild=JSON.parse(await readFile(RUNNER_TEMP+'/coser4-audit.json','utf8'));
 const staged=after.modules.find(m=>m.name===after.main_module);
 assert(rebuild?.mode==='readonly-audit'&&rebuild.writes===0&&rebuild.activeWorker===lastReviewed&&rebuild.findings?.status==='pass'&&canonicalSHA(Buffer.from(staged.content_base64,'base64'))===rebuild.candidateCanonicalSHA256,'Candidate canonical executable differs from reviewed rebuild');
 const publicGet=async(action,ext='')=>{
  const r=await fetch(live+'?action='+action+'&tenant=tuibile'+ext,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10_000)});
  assert(r.ok,'2BL public health check did not return a success response');
  return r.json();
 };
 async function smoke(phase){
  const p=await publicGet('ping');
  assert(p.ok===true&&String(p.supabase||'').includes('正常'),'Existing 2BL backend did not pass its health check');
  {
   const x=await publicGet('coserSettings','&sessionId='+scope);
   assert(x.readiness?.enabled===false&&x.readiness?.receive===false&&['debut','talent','duo'].every(k=>x[k]?.open===false)&&(phase==='before'||x.photographer?.open===false),'Public Coser intake must remain off');
  }
 }
 const record=await guardedPromotion({next,readTraffic:async()=>(await get(dep)).deployments?.[0],
 sendTraffic:version=>request(dep,'POST',{strategy:'percentage',versions:[{version_id:version,percentage:100}],
  annotations:{'workers/message':version===next?'2BL Coser photographer closed rollout':'Rollback Coser photographer closed rollout'}}),smoke});
 console.log(JSON.stringify(record));
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)run().catch(e=>{console.error(e.message);process.exitCode=1;});
