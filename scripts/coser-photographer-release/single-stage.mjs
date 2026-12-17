import {createHash} from 'node:crypto';
import {writeFile,readFile,mkdtemp,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {canonicalSHA} from './canonical.mjs';
import {stageInactive} from './stage.mjs';
const check=(x,m)=>{if(!x)throw Error(m)};
const {GITHUB_ACTIONS,GITHUB_REPOSITORY,GITHUB_REF,GITHUB_EVENT_NAME,RUNNER_TEMP,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,COSER_PHOTO4_MODE}=process.env;
const commit='4b2f8471b0e24e7f89229868b2c476389f183134';
const current='cef4e240-b23f-4ac1-826a-16bf0dd8306f',currentSha='0672eef19a1dc4a08f5f96b63d7fb7c309b0ffedc52db099d917d661bc8321d6';
const reference='76c2d8cb-591b-4a4e-b11d-d6888da01410',referenceSha='97659d25cce6c703505d5e399c46da66433dfa0aa99946edc8d3f6dc206d233a';
check(GITHUB_ACTIONS==='true'&&GITHUB_REPOSITORY==='ndiangrace-create/2bL'&&GITHUB_REF==='refs/heads/main'&&GITHUB_EVENT_NAME==='workflow_dispatch'&&RUNNER_TEMP&&token&&/^[a-f0-9]{32}$/.test(account??''),'Protected main workflow and credentials required');
check(['audit','stage-photographer-closed'].includes(COSER_PHOTO4_MODE),'Unsupported action');
const repo=resolve(process.argv[2]??'candidate');
check(spawnSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).stdout?.trim()===commit,'Unreviewed checkout');
const route='/accounts/'+account+'/workers';
async function request(path,method='GET',data){
 check(path.startsWith(route+'/'),'Outside intended service');
 check(method==='GET'||(COSER_PHOTO4_MODE==='stage-photographer-closed'&&method==='POST'&&/^\/workers\/[a-zA-Z0-9_-]+\/versions$/.test(path.slice(route.length))&&data?.deploy===false),'No deployment or other write permitted');
 const r=await fetch('https://api.cloudflare.com/client/v4'+path,{method,redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 if(!r.ok){const e=new Error('Worker provider '+method+' returned HTTP '+r.status);e.status=r.status;throw e}
 const j=await r.json();check(j.success===true&&j.result,'Provider response incomplete');return j.result;
}
const get=p=>request(p);
const traffic=async()=>{const d=(await get(route+'/scripts/2bl-v7/deployments')).deployments?.[0];check(d?.versions?.length===1&&d.versions[0].version_id===current&&Number(d.versions[0].percentage)===100,'Unexpected active deployment; re-review needed');return d.id};
const active=await traffic(),w=await get(route+'/workers/2bl-v7');
check(w.name==='2bl-v7'&&/^[A-Za-z0-9_-]{1,90}$/.test(w.id??''),'Wrong Worker');
async function getBytes(id,sha){
 const v=await get(route+'/workers/'+w.id+'/versions/'+id+'?include=modules');
 const m=v.modules?.filter(x=>x.name===v.main_module);
 check(v.id===id&&m?.length===1&&m[0].content_type==='application/javascript+module','Invalid reviewed script');
 const bytes=Buffer.from(m[0].content_base64,'base64');
 check(createHash('sha256').update(bytes).digest('hex')===sha,'Worker digest changed');
 return bytes;
}
await getBytes(current,currentSha);
const base=await getBytes(reference,referenceSha);
check(await traffic()===active,'Active traffic changed during audit');
const d=await mkdtemp(join(RUNNER_TEMP,'coser-photo-link-'));
try{
 const source=join(d,'base.mjs'),out=join(d,'candidate.mjs');
 await writeFile(source,base,{flag:'wx',mode:0o600});
 const qa=spawnSync(process.execPath,['verify-retained-routes.mjs',source,out],{cwd:join(repo,'coser-protected-candidate','2bl-coser-native-release'),env:{PATH:process.env.PATH},encoding:'utf8',timeout:90000});
 check(qa.status===0,'Retained-route build failed');
 const findings=JSON.parse(qa.stdout);
 check(findings.status==='pass'&&findings.sourceSha256===referenceSha&&findings.originalRoutesUnchanged===8&&findings.vendorSessionUnaffected===true&&findings.adminOnlyPublicClosed===true&&findings.retiredOnlineIdentityActions===7,'Retained route test result incomplete');
 check(await traffic()===active,'Active version changed');
 const candidate=await readFile(out);
 if(COSER_PHOTO4_MODE==='stage-photographer-closed'){
  const result=await stageInactive({get,createVersion:(p,body)=>request(p,'POST',body),account,expectedVersion:current,expectedHash:currentSha,candidate,commit,organizerSettings:true});
  await writeFile(join(RUNNER_TEMP,'coser4-single-stage.json'),JSON.stringify({...result,commit,workflowRun:process.env.GITHUB_RUN_ID}),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(result));
 }else console.log(JSON.stringify({mode:'readonly-audit',activeWorker:current,candidateSHA256:createHash('sha256').update(candidate).digest('hex'),candidateCanonicalSHA256:canonicalSHA(candidate),findings,writes:0}));
}finally{await rm(d,{recursive:true,force:true});}
