import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {getVerifiedSource} from '../../scripts/read-active-2bl.mjs';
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
 const source=join(work,'live.mjs');
 await writeFile(source,bytes,{mode:0o600,flag:'wx'});
 const result=spawnSync(process.execPath,[resolve('verification/huanri-contest-pricing/verify-current-worker.mjs'),repo,source],{env:{PATH:env.PATH},encoding:'utf8',timeout:90000,maxBuffer:100000});
 if(result.status!==0){
  const clean=(result.stderr||'').split('\n').find(s=>/^(?:AssertionError.*: Current live symbol differs|Error: (?:original payment lookup changed|original finance hook missing|missing h[A-Z][a-zA-Z]+)$)/.test(s));
  throw Error(clean??'Current production module did not pass the candidate route checks');
 }
 const r=JSON.parse(result.stdout.trim());
 check(r.passed===true&&r.baseSha256===digest&&r.retained===12&&r.closed===4&&/^[a-f0-9]{64}$/.test(r.candidateSha256),'Unexpected build report');
 await verified();
 console.log(JSON.stringify({...r,version:publicReport.version,writes:0}));
}finally{await rm(work,{force:true,recursive:true});}
