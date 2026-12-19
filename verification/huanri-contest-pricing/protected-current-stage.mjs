import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {getVerifiedSource} from '../../scripts/read-active-2bl.mjs';
import {stageInactive} from './stage-current-worker.mjs';
import {createHash} from 'node:crypto';
const check=(x,m)=>{if(!x)throw Error(m)};
const env=process.env, account=env.CLOUDFLARE_ACCOUNT_ID,token=env.CLOUDFLARE_API_TOKEN;
check(env.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY==='ndiangrace-create/2bL'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&token&&env.RUNNER_TEMP,'Protected read-only build required');
const version='f6a3d0ee-5632-4d30-91fd-7858e315b79c',digest='cf4abe2a54ae63d079ed9e6462e34be825155c5a33e16fa98708dd041a4ad927';
const candidate='583c2fba0a0216fe5d3db65680528af4bea6f77f';
const repo=resolve('candidate');
check(spawnSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).stdout?.trim()===candidate,'Isolated verification checkout differs');
const sdk='https://api.cloudflare.com/client/v4';
const get=async route=>{
 check(route.startsWith('/accounts/'+account+'/workers/'),'Unexpected Worker scope');
 const response=await fetch(sdk+route,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});
 check(response.ok,'Worker read returned HTTP '+response.status);
 const body=await response.json();
 check(body.success===true&&body.result,'Missing Worker version');
 return body.result;
};
const verified=()=>getVerifiedSource({get,account,expectedVersion:version,expectedDigest:digest});
const {bytes,publicReport}=await verified();
const work=await mkdtemp(join(env.RUNNER_TEMP,'huanri-real-build-'));
try{
 const source=join(work,'live.mjs'), output=join(work,'candidate.mjs');
 check(env.STAGE_ONLY==='stage-without-traffic','Stage-only phrase missing');
 await writeFile(source,bytes,{mode:0o600,flag:'wx'});
 const result=spawnSync(process.execPath,[resolve('verification/huanri-contest-pricing/verify-current-worker.mjs'),repo,source,output],{env:{PATH:env.PATH},encoding:'utf8',timeout:90000,maxBuffer:100000});
 if(result.status!==0){
  const clean=(result.stderr||'').split('\n').find(s=>/^(?:AssertionError.*: Current live symbol differs|Error: (?:original payment lookup changed|original finance hook missing|missing h[A-Z][a-zA-Z]+)$)/.test(s));
  throw Error(clean??'Current production module did not pass the candidate route checks');
 }
 const r=JSON.parse(result.stdout.trim());
 check(r.passed===true&&r.baseSha256===digest&&r.retained===12&&r.closed===4&&/^[a-f0-9]{64}$/.test(r.candidateSha256),'Unexpected build report');
 await verified();
 const formalFront=await Promise.all(['index.html','admin.html','coser-staff-ui.mjs','coser-export.mjs'].map(async path=>{
  const get=await fetch('https://2b-love.com/'+path,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
  check(get.ok,'Cannot verify formal '+path);
  const sign=x=>createHash('sha256').update(x).digest('hex');
  return {file:path,exactMatchWithMain:sign(Buffer.from(await get.arrayBuffer()))===sign(await readFile(path))};
 }));
 console.log(JSON.stringify({currentFrontChecks:formalFront}));
 const body=await readFile(output);
 check(createHash('sha256').update(body).digest('hex')===r.candidateSha256,'Verified executable changed');
 const api=async(route,payload)=>{
   check(/^\/accounts\/[a-f0-9]{32}\/workers\/workers\/[A-Za-z0-9_-]+\/versions$/.test(route)&&route.startsWith('/accounts/'+account+'/')&&payload.deploy===false,'Only an inactive version may be created');
   const response=await fetch(sdk+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload)});
   check(response.ok,'Inactive version request returned HTTP '+response.status);
   const j=await response.json();
   check(j.success===true&&j.result,'Inactive version result unconfirmed');
   return j.result;
 };
 const inspectedGet=async route=>{try{return await get(route)}catch(e){if(e.message.endsWith(' 404'))e.status=404;throw e}};
 const stage=await stageInactive({get:inspectedGet,createVersion:api,account,expectedVersion:version,expectedHash:digest,candidate:body,commit:env.GITHUB_SHA});
 console.log(JSON.stringify({sourceVerified:publicReport.version,...stage}));
}finally{await rm(work,{force:true,recursive:true});}
