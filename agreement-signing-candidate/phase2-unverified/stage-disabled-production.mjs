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
const reviewedBaseSha='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165';
const immutableConfigKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const ignoredVersionKeys=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const settingsFields=['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'];
const sortObj=value=>Array.isArray(value)?value.map(sortObj):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortObj(value[key])])):value;
const stable=value=>JSON.stringify(sortObj(value));
const hasContent=value=>value!=null&&(typeof value!=='object'||Object.keys(value).length>0);
const semantics=(x,k)=>x[k]??(['compatibility_flags','bindings','containers','package_dependencies'].includes(k)?[]:undefined);
let phase='INITIAL';
const readyNames=['AGREEMENT_SIGNING_PRODUCTION_READY','AGREEMENT_SIGNING_OUTBOX_SCHEDULER_READY','AGREEMENT_SIGNING_COSER_READY','AGREEMENT_SIGNING_ROSTER_LABELS_READY','AGREEMENT_TEMPLATE_V2_ENABLED','COSER_NATIVE_ATTENDANCE_READY'];
const secretNames=['AGREEMENT_SIGNING_IDENTITY_KEY','AGREEMENT_SIGNING_OTP_KEY','AGREEMENT_SIGNING_INVITE_KEY','AGREEMENT_SIGNING_MAIL_KEY','AGREEMENT_SIGNING_OTP_OUTBOX_KEY'];
let addedBindings;
function intendedBindings(current){
 if(!Array.isArray(current)||current.length!==41||new Set(current.map(x=>x.name)).size!==current.length)throw Error('Invalid baseline binding inventory.');
 const canon=current.map(x=>({name:x.name,type:x.type})).sort((a,b)=>a.name.localeCompare(b.name));
 if(digest(JSON.stringify(canon))!=='94333757b73b6f9548f2132020f92a3b20bdf353afd5ef3e4517cb3493e2b878')throw Error('Baseline names/types changed.');
 if(!['COSER_NATIVE_REGISTRATION_READY','COSER_NATIVE_DATE_READY','COSER_FULL_EXPORT_READY'].every(n=>current.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='true')))throw Error('Existing flags changed');
 if(current.some(b=>['AGREEMENT_SIGNING_TEST_ONLY','AGREEMENT_SIGNING_STAGING_DB'].includes(b.name)))throw Error('Fixture flags prohibited');
 if(!addedBindings){
 if(!current.some(b=>b.name==='MAIL_FROM'&&b.type==='secret_text')||!current.some(b=>b.name==='RESEND_KEY'&&b.type==='secret_text'))throw Error('Existing provider binding missing');
 // Disabled only: no sender/tenant guessing. Verified effective organization sender/reply only; later live enable requires fresh exact tenant sender comparison.
 const from='兔彼樂共創活動 <noreply@ndian.live>',reply='ndiangrace@gmail.com'; // Exact effective tenant ctx sender/reply verified read-only by owner DB audit; no provider secret read.
 if(!from||!reply||/[\r\n]/.test(from)||!/^([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+|[^<>]+ <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>)$/.test(from)||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(reply))throw Error('Sender config unavailable; no stage');
 const plains={...Object.fromEntries(readyNames.map(n=>[n,'false'])),'AGREEMENT_SIGNING_MODE':'production-reviewed-v1','AGREEMENT_SIGNING_SCHEMA_REVISION':'2bl-signing-production-v1-20261231','AGREEMENT_SIGNING_OUTBOX_CRON':'* * * * *','AGREEMENT_SIGNING_MAIL_MODE':'provider-idempotent','AGREEMENT_SIGNING_FRONTEND_URL':'https://2b-love.com/','AGREEMENT_SIGNING_MAIL_FROM':from,'AGREEMENT_SIGNING_MAIL_REPLY_TO':reply,'AGREEMENT_SIGNING_MAIL_KEY_ID':'invite-'+crypto.randomUUID(),'AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID':'otp-'+crypto.randomUUID()};
 addedBindings=[...Object.entries(plains).map(([name,text])=>({name,type:'plain_text',text})),...secretNames.map(name=>({name,type:'secret_text',text:crypto.randomBytes(32).toString('hex')}))];
 if(addedBindings.length!==20||new Set(addedBindings.filter(x=>x.type==='secret_text').map(x=>x.text)).size!==5)throw Error('Invalid new binding inventory.');
 }
 if(addedBindings.some(x=>current.some(b=>b.name===x.name)))throw Error('Binding collision');
 return [...current.map(x=>({...x})),...addedBindings];
}
function metadataEqual(a,b){
 for(const k of immutableConfigKeys){
  const aa=k==='bindings'?intendedBindings(semantics(a,k)):semantics(a,k),bb=semantics(b,k);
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
 const data={deploy:false,annotations:{'workers/message':'2BL signatures disabled inactive '+commit.slice(0,12)}};
 for(const k of immutableConfigKeys)if(current[k]!==undefined)data[k]=current[k];
 if(!Array.isArray(current.bindings)||current.bindings.length===0)throw Error('No baseline binding inventory.');
 data.bindings=intendedBindings(current.bindings).map(binding=>{
  if(!['secret_text','secret_key','plain_text','ai','json'].includes(binding.type)&&!(binding.name==='FRIENDLY_APPLICATION_LIMITER'&&['ratelimit','rate_limit'].includes(binding.type)&&String(binding.namespace_id)==='29120731'&&binding.simple?.limit===12&&binding.simple?.period===60)||!binding.name)throw Error('Unrecognized binding requires explicit review.');
  if(binding.type==='secret_text'||binding.type==='secret_key'){if(secretNames.includes(binding.name))return {name:binding.name,type:'secret_text',text:binding.text};return {name:binding.name,type:'inherit',version_id:current.id};}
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
 if(!['audit','stage'].includes(mode))throw Error('Either audit or stage only.');
 const account=process.env.CLOUDFLARE_ACCOUNT_ID||'',token=process.env.CLOUDFLARE_API_TOKEN||'';
 const expected=process.env.EXPECTED_CLOUDFLARE_VERSION_ID||'',commit=process.env.EXPECTED_COMMIT||'';
 const privateDir=process.env.OVERLAY_PRIVATE_DIR||'';
 const prior=JSON.parse(fs.readFileSync('.automation/cloudflare-baseline.json','utf8'));
 if(!/^[a-f0-9]{32}$/.test(account)||!token||account.slice(-6)!==prior.cloudflare_account_suffix||prior.worker_name!==worker)throw Error('Cloudflare account does not match reviewed 2BL account.');
 if((!uuid.test(expected)||expected!=='e2293602-1619-4474-aca5-f400b784f615'||!sha.test(commit)||!path.isAbsolute(privateDir)||!path.resolve(privateDir).startsWith(path.resolve(os.tmpdir())+path.sep)&&!path.resolve(privateDir).startsWith(path.resolve(process.env.RUNNER_TEMP||os.tmpdir())+path.sep)))throw Error('Require reviewed Worker UUID, commit, and private temporary path.');
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/qa/signature-production-capable-20261231'||(mode==='stage'&&process.env.GITHUB_EVENT_NAME!=='push'))throw Error('Protected dedicated release branch only.');
 const scripts='/accounts/'+account+'/workers/scripts/'+worker;
 const json=async(route,method='GET',body)=>{
   let response;
   try{response=await fetch(api+route,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(45000)});}
   catch{throw Error('Cloudflare '+method+' response unavailable; inspect active version before retrying.');}
   const payload=await response.json().catch(()=>null);
   if(!response.ok||payload?.success!==true||payload.result==null)throw Error('Cloudflare '+method+' rejected the operation (HTTP '+response.status+').');
   return payload.result;
 };
 phase='IDENTITY';const info=await json('/accounts/'+account+'/workers/workers/'+worker);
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
 phase='ACTIVE_DEPLOYMENT';const last=await deployed();
 if(last.id!=='8f262608-4cea-400e-8bf5-24fc020112a8')throw Error('Active deployment ID not reviewed.');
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
 phase='CONFIG';const config=await snapshot();

 if(config!=='9b3f10a9479f0f1949ef3db633197fc93ef5055342c5f0440dc975536d67003d')throw Error('Active configuration changed from reviewed digest.');
 phase='BINDING_CONFIG';intendedBindings(current.bindings);
 phase='CANDIDATE';const patched=fs.readFileSync(path.join(privateDir,'worker.bundle.mjs'));
 if(digest(patched)!=='ecfc86f94f472b6ab349c09d6a69e0b424355074a16e715f2ce6b25e6f350ced')throw Error('Candidate differs from exact runtime validated fingerprint.');
 const syntax=spawnSync(process.execPath,['--check','--input-type=module'],{input:patched,stdio:['pipe','ignore','ignore']});
 if(syntax.status!==0)throw Error('Exact active Worker candidate does not parse.');
 const digestCandidate = digest(patched);
 console.log(JSON.stringify({mode,previousVersion:expected,candidateSha256:digestCandidate,onlyChanges:'exact signing runtime, all 6 new readiness flags false, 5 independent server secret bindings and 9 config values; existing scope preserved',configDigest:config,readyNames,previousBindingCount:current.bindings.length,intendedBindingCount:intendedBindings(current.bindings).length}));
 if(mode==='audit')return;
 if('ecfc86f94f472b6ab349c09d6a69e0b424355074a16e715f2ce6b25e6f350ced'!==digestCandidate)throw Error('Candidate fingerprint does not match prior audit.');
 phase='STAGE_ONLY';const candidate=await json(versions,'POST',versionInput(current,patched,commit));
 const candidateId=confirmId(candidate);
 if(candidateId===expected)throw Error('Cloudflare did not stage a distinct version.');
 phase='STAGED_READ';let staged;
 for(let attempt=0;attempt<6;attempt++){
  try{staged=await readVersion(candidateId);break;}
  catch(e){if(attempt===5||String(e?.message)!=='Cloudflare GET rejected the operation (HTTP 404).')throw e;await sleep(1800);}
 }
 phase='STAGED_CONFIG';metadataEqual(current,staged);
 if(!readyNames.every(n=>staged.bindings.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='false')))throw Error('Staged readiness flags differ.');
 const stagedMain=inspectVersion(staged);
 if(!moduleBytes(stagedMain).equals(patched)||staged.modules.length!==current.modules.length)throw Error('Staged Worker executable differs; old version still serves traffic.');
 for(const mod of current.modules.filter(x=>x.name!==main.name)){
  const copy=staged.modules.find(x=>x.name===mod.name);
  if(!copy||copy.content_type!==mod.content_type||!moduleBytes(copy).equals(moduleBytes(mod)))throw Error('A supplemental Worker module differed.');
 }
 phase='UNCHANGED_TRAFFIC';const still=await deployed();
 if(still.id!==last.id||still.current!==expected||await snapshot()!==config)throw Error('Active Worker state changed. Candidate was not promoted.');
 console.log(JSON.stringify({stage:'verified inactive',stagedVersion:candidateId,rollbackVersion:expected,sourceSha256:digestCandidate,trafficChanged:false,activeDeployment:last.id,configDigest:config,bindingCount:staged.bindings.length,secretBindingCount:staged.bindings.filter(b=>secretNames.includes(b.name)&&b.type==='secret_text').length,allNewFlagsDisabled:true,nameTypeFingerprint:digest(JSON.stringify(staged.bindings.map(b=>({name:b.name,type:b.type})).sort((a,b)=>a.name.localeCompare(b.name))))}));
}
main().catch(e=>{console.error('STAGE_REJECTED_NO_PROMOTE '+phase);process.exitCode=1;});
