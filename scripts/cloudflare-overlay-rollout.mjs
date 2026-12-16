import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const worker='2bl-v7', repo='ndiangrace-create/2bL';
const api='https://api.cloudflare.com/client/v4';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/;
const file=name=>fileURLToPath(new URL(name,import.meta.url));
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const cleanSource=bytes=>bytes.toString('utf8').replace(/\n$/,'');
const reviewedBaseSha='c9520425fa9f49658ab1b1a6dd4d85bdcb79cb7bb2230b8fa15bd32e42d2f2ed';
const immutableConfigKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const ignoredVersionKeys=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const settingsFields=['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'];
const sortObj=value=>Array.isArray(value)?value.map(sortObj):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortObj(value[key])])):value;
const stable=value=>JSON.stringify(sortObj(value));
const hasContent=value=>value!=null&&(typeof value!=='object'||Object.keys(value).length>0);
const semantics=(x,k)=>x[k]??(['compatibility_flags','bindings','containers','package_dependencies'].includes(k)?[]:undefined);
function metadataEqual(a,b){
 for(const k of immutableConfigKeys){
  const aa=semantics(a,k),bb=semantics(b,k);
  // Cloudflare can return additional masked metadata for a binding; all non-secret fields must be exact.
  const normalized=x=>k==='bindings'?x.map(binding=>binding.type==='secret_text'||binding.type==='secret_key'?{name:binding.name,type:binding.type}:binding).sort((m,n)=>m.name.localeCompare(n.name)):k==='compatibility_flags'?[...x].sort():x;
  if(stable(normalized(aa))!==stable(normalized(bb))) throw Error('Staged Worker configuration differs: '+k);
 }
}
function moduleBytes(module){
 if(typeof module?.content_base64!=='string'||!module.content_base64.length)throw Error('Worker module is not readable.');
 return Buffer.from(module.content_base64,'base64');
}
function inspectVersion(v){
 if(!v||!Array.isArray(v.modules)||!v.modules.length||typeof v.main_module!=='string')throw Error('Missing explicit executable Worker module.');
 const names=v.modules.map(m=>m.name);
 if(names.some(n=>typeof n!=='string'||!n)||new Set(names).size!==names.length)throw Error('Ambiguous Worker module inventory.');
 const code=v.modules.filter(m=>/javascript|ecmascript/i.test(m.content_type||'')||/\.(?:mjs|cjs|js)$/i.test(m.name));
 if(code.length!==1||code[0].name!==v.main_module||code[0].content_type!=='application/javascript+module')throw Error('Unexpected Worker executable module type or count.');
 if(v.modules.some(m=>/(?:source.?map|\.map$)/i.test(m.name||'')&&m.name!==v.main_module))throw Error('Original version contains a source map; prepare a matching map before deployment.');
 if(hasContent(v.assets)||hasContent(v.migrations)||hasContent(v.migration_tag)||hasContent(v.containers))throw Error('Assets or migrations require a separately reviewed preservation method.');
 const unknown=Object.keys(v).filter(k=>!immutableConfigKeys.includes(k)&&!ignoredVersionKeys.has(k)&&hasContent(v[k]));
 if(unknown.length)throw Error('Unexpected Worker version field(s): '+unknown.sort().join(', '));
 return code[0];
}

function versionInput(current,patched,commit){
 const original=inspectVersion(current);
 const data={deploy:false,annotations:{'workers/message':'2BL approved member email self-service '+commit.slice(0,12)}};
 for(const k of immutableConfigKeys)if(current[k]!==undefined)data[k]=current[k];
 if(!Array.isArray(current.bindings)||current.bindings.length===0)throw Error('No baseline binding inventory.');
 data.bindings=current.bindings.map(binding=>{
  if(!['secret_text','secret_key','plain_text','ai','json'].includes(binding.type)&&!(binding.name==='FRIENDLY_APPLICATION_LIMITER'&&['ratelimit','rate_limit'].includes(binding.type)&&String(binding.namespace_id)==='29120731'&&binding.simple?.limit===12&&binding.simple?.period===60)||!binding.name)throw Error('Unrecognized binding requires explicit review.');
  if(binding.type==='secret_text'||binding.type==='secret_key')return {name:binding.name,type:'inherit',version_id:current.id};
  return binding;
 });
 data.modules=current.modules.map(m=>m.name===original.name?{...m,content_base64:patched.toString('base64')}:m);
 return data;
}

function confirmId(result){
 const id=result?.id;
 if(typeof id!=='string'||!uuid.test(id))throw Error('Cloudflare did not return a full version UUID.');
 return id;
}
function activeVersion(data){
 const ds=data?.deployments;
 if(!Array.isArray(ds)||!ds.length||!ds[0].id||!Array.isArray(ds[0].versions)||ds[0].versions.length!==1||Number(ds[0].versions[0].percentage)!==100)throw Error('No verifiable single version serves 100% of traffic.');
 const current=ds[0].versions[0].version_id;
 if(typeof current!=='string'||!uuid.test(current))throw Error('Missing full active version UUID.');
 return {id:ds[0].id,current};
}

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const mode=process.argv[2];
 if(!['probe','prepare','activate','check'].includes(mode))throw Error('Choose probe, check, prepare, or activate.');
 const account=process.env.CLOUDFLARE_ACCOUNT_ID||'',token=process.env.CLOUDFLARE_API_TOKEN||'';
 const expected=process.env.EXPECTED_CLOUDFLARE_VERSION_ID||'',commit=process.env.EXPECTED_COMMIT||'';
 const privateDir=process.env.OVERLAY_PRIVATE_DIR||'';
 const prior=JSON.parse(fs.readFileSync('.automation/cloudflare-baseline.json','utf8'));
 if(!/^[a-f0-9]{32}$/.test(account)||!token||account.slice(-6)!==prior.cloudflare_account_suffix||prior.worker_name!==worker)throw Error('Cloudflare account does not match reviewed 2BL account.');
 if(mode!=='probe'&&(!uuid.test(expected)||expected!=='e3cd580c-d46a-4364-bbfd-1fa75ffadca8'||!sha.test(commit)||!path.isAbsolute(privateDir)||!path.resolve(privateDir).startsWith(path.resolve(os.tmpdir())+path.sep)&&!path.resolve(privateDir).startsWith(path.resolve(process.env.RUNNER_TEMP||os.tmpdir())+path.sep)))throw Error('Require reviewed Worker UUID, commit, and private temporary path.');
 if(!['probe','check'].includes(mode)&&(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/main'||!['workflow_dispatch','push'].includes(process.env.GITHUB_EVENT_NAME)||process.env.PROTECTED_DEPLOYMENT_APPROVAL!=='確認部署 2bl-v7'))throw Error('Authorized protected deployment workflow only.');
 if(mode==='check'&&(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_EVENT_NAME!=='pull_request'))throw Error('Read-only PR preflight only.');
 if(['prepare','check'].includes(mode))fs.mkdirSync(privateDir,{mode:0o700});
 const scripts='/accounts/'+account+'/workers/scripts/'+worker;
 const json=async(route,method='GET',body)=>{
   let response;
   try{response=await fetch(api+route,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(45000)});}
   catch{throw Error('Cloudflare '+method+' response unavailable; inspect active version before retrying.');}
   const payload=await response.json().catch(()=>null);
   if(!response.ok||payload?.success!==true||payload.result==null)throw Error('Cloudflare '+method+' rejected the operation (HTTP '+response.status+').');
   return payload.result;
 };
 const info=await json('/accounts/'+account+'/workers/workers/'+worker);
 if(info.name!==worker||typeof info.id!=='string'||!/^[a-zA-Z0-9_-]{1,90}$/.test(info.id))throw Error('Cloudflare worker identification differed.');
 if(info.has_assets)throw Error('Existing Worker assets require separate reviewed preservation.');
 const versions='/accounts/'+account+'/workers/workers/'+encodeURIComponent(info.id)+'/versions';
 const readVersion=id=>json(versions+'/'+id+'?include=modules,sourcemaps');
 const deployed=()=>json(scripts+'/deployments').then(activeVersion);
 const snapshot=async()=>{
  const [triggers,subdomain,settings,workerData]=await Promise.all([json(scripts+'/schedules'),json(scripts+'/subdomain'),json(scripts+'/settings'),json('/accounts/'+account+'/workers/workers/'+worker)]);
  // Full data in RAM only; compare digest, never store readable values or log request bodies.
  const schedules=triggers?.schedules||triggers;
  if(!Array.isArray(schedules)||schedules.some(x=>typeof x?.cron!=='string'))throw Error('Cloudflare Cron settings could not be verified.');
  const domains=await json('/accounts/'+account+'/workers/domains');
  const zones=await json('/zones?account.id='+account+'&per_page=50');
  if(!Array.isArray(domains)||!Array.isArray(zones)||zones.length>=50)throw Error('Route or domain inventory could not be verified on a single page.');
  const zoneRoutes=await Promise.all(zones.map(zone=>json('/zones/'+encodeURIComponent(zone.id)+'/workers/routes').then(routes=>{
   if(!Array.isArray(routes))throw Error('One zone route inventory is missing.');
   return routes.filter(route=>route.script===worker).map(route=>({id:route.id,pattern:route.pattern,zone:zone.name}));
  })));
  if(typeof subdomain.enabled!=='boolean'||typeof subdomain.previews_enabled!=='boolean')throw Error('Cloudflare dev/preview settings could not be verified.');
  return digest(stable({triggers:schedules.map(x=>x.cron).sort(),subdomain:Object.fromEntries(['enabled','previews_enabled'].map(k=>[k,subdomain[k]])),settings:Object.fromEntries(settingsFields.map(k=>[k,settings[k]??workerData[k]])),domains:domains.filter(x=>String(x.service||x.script||'')===worker).map(x=>x.id).sort(),routes:zoneRoutes.flat().sort((a,b)=>a.id.localeCompare(b.id))}));
 };
 const last=await deployed();
 if(mode==='probe'){
  const live=await readVersion(last.current);
  if(confirmId(live)!==last.current)throw Error('Version response differs from 100% target.');
  const entry=inspectVersion(live),bytes=moduleBytes(entry);
  const matches=digest(bytes)===reviewedBaseSha;
  console.log(JSON.stringify({worker,activeVersionUuid:last.current,activeDeploymentId:last.id,liveSha256:digest(bytes),matchesReviewedSource:matches,configDigest:await snapshot(),moduleCount:live.modules.length}));
  if(!matches)throw Error('Live executable does not match this rollout baseline.');
  return;
 }
 if(last.current!==expected)throw Error('Active deployment does not match reviewed full UUID.');
 const current=await readVersion(expected);
 if(confirmId(current)!==expected)throw Error('Wrong baseline response version UUID.');
 const main=inspectVersion(current);
 const base=moduleBytes(main);
 if(digest(base)!==reviewedBaseSha)throw Error('Live Worker source changed; no candidate or upload attempted.');
 const config=await snapshot();
 const currentPath=path.join(privateDir,'current.mjs'),patchedPath=path.join(privateDir,'patched.mjs'),proofPath=path.join(privateDir,'prepared.json');
 if(['prepare','check'].includes(mode)){
  fs.writeFileSync(currentPath,base,{flag:'wx',mode:0o600});
  const buildDir=fs.mkdtempSync(path.join(privateDir,'verified-input-'));
  const buildPath=path.join(buildDir,'worker.js');
  const patchPath=file('member-email-self-service-context.patch');
  if(!fs.readFileSync(patchPath,'utf8').startsWith('--- a/worker.js\n+++ b/worker.js\n'))throw Error('Unexpected patch target.');
  fs.writeFileSync(buildPath,base,{flag:'wx',mode:0o600});
  try {
   for(const args of [['apply','--check','--no-index','--whitespace=nowarn',patchPath],['apply','--no-index','--whitespace=nowarn',patchPath]]){
    if(spawnSync('git',args,{cwd:buildDir,stdio:'ignore'}).status!==0)throw Error('Reviewed patch context does not match the live Worker; no upload attempted.');
   }
   const patched=fs.readFileSync(buildPath);
   if(base.equals(patched))throw Error('Patch did not produce a new candidate.');
   fs.writeFileSync(patchedPath,patched,{flag:'wx',mode:0o600});
   if(spawnSync(process.execPath,['--check',patchedPath],{stdio:'ignore'}).status!==0)throw Error('Candidate syntax validation did not pass.');
   fs.writeFileSync(proofPath,JSON.stringify({commit,priorDeployment:last.id,config,version:expected,outputSha256:digest(patched),patchSha256:digest(fs.readFileSync(patchPath))}),{flag:'wx',mode:0o600});
  } finally {fs.rmSync(buildDir,{recursive:true,force:true});}
  console.log('Read-only preflight validated Worker UUID, source, configuration, and rollback target.');
  return;
 }
 const prepared=JSON.parse(fs.readFileSync(proofPath,'utf8'));
 if(prepared.commit!==commit||prepared.priorDeployment!==last.id||prepared.config!==config||prepared.version!==expected)throw Error('Worker state changed since preflight; no upload attempted.');
 const strictReport=JSON.parse(fs.readFileSync(path.join(privateDir,'contract/.automation/data-contract-report.json'),'utf8'));
 if(strictReport.project_id!=='douhmxipedgpfbvfynbq'||strictReport.deployment_ready!==true||strictReport.blockers.length!==0)throw Error('Strict Supabase/contract check has not passed.');
 const patched=fs.readFileSync(patchedPath);
 const contractWorker=fs.readFileSync(path.join(privateDir,'contract/worker.js'));
 if(!patched.equals(contractWorker)||digest(patched)!==prepared.outputSha256||digest(fs.readFileSync(file('member-email-self-service-context.patch')))!==prepared.patchSha256)throw Error('Tested source differs from candidate.');
 const candidate=await json(versions,'POST',versionInput(current,patched,commit));
 const candidateId=confirmId(candidate);
 if(candidateId===expected)throw Error('Cloudflare did not stage a distinct version.');
 // At this point the new version exists but no traffic assignment has changed.
 let staged;
 for(let attempt=0;attempt<6;attempt++){
  try{staged=await readVersion(candidateId);break;}
  catch(e){
   if(attempt===5||String(e?.message)!=='Cloudflare GET rejected the operation (HTTP 404).')throw e;
   await sleep(1800);
  }
 }
 metadataEqual(current,staged);
 const stagedMain=inspectVersion(staged);
 if(!moduleBytes(stagedMain).equals(patched))throw Error('Staged Worker executable differs; old version still serves traffic.');
 for(const m of current.modules.filter(x=>x.name!==main.name)){
  const copy=staged.modules.find(x=>x.name===m.name);
  if(!copy||copy.content_type!==m.content_type||!moduleBytes(copy).equals(moduleBytes(m)))throw Error('A staged supplemental Worker module differed.');
 }
 if(staged.modules.length!==current.modules.length)throw Error('Staged module inventory size changed.');
 const still=await deployed();
 if(still.id!==last.id||still.current!==expected||await snapshot()!==config)throw Error('Worker state drifted before activation; staged version left inactive.');
 console.log(JSON.stringify({stage:'verified before traffic change',rollbackVersion:expected,stagedVersion:candidateId}));
 const dep=await json(scripts+'/deployments','POST',{strategy:'percentage',versions:[{version_id:candidateId,percentage:100}],annotations:{'workers/message':'2BL approved member email self-service '+commit.slice(0,12)}});
 let verified=false;
 for(let i=0;i<5;i++){
  const after=await deployed();
  if(after.current===candidateId&&after.id===dep.id){verified=true;break;}
  if(after.current!==expected)break;
  await sleep(2000);
 }
 if(!verified||await snapshot()!==config)throw Error('Activated state mismatched: inspect deployment and use logged rollback version under the approved rollback procedure.');
 console.log(JSON.stringify({stage:'traffic verified',worker,version:candidateId,rollbackVersion:expected,sourceSha256:digest(patched)}));
}

main().catch(e=>{console.error(String(e?.message||'Controlled deployment failed.'));process.exitCode=1;});
