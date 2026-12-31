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
const configValues={'AGREEMENT_SIGNING_MODE':'production-reviewed-v1','AGREEMENT_SIGNING_SCHEMA_REVISION':'2bl-signing-production-v1-20261231','AGREEMENT_SIGNING_OUTBOX_CRON':'* * * * *','AGREEMENT_SIGNING_MAIL_MODE':'provider-idempotent','AGREEMENT_SIGNING_FRONTEND_URL':'https://2b-love.com/','AGREEMENT_SIGNING_MAIL_FROM':'兔彼樂共創活動 <noreply@ndian.live>','AGREEMENT_SIGNING_MAIL_REPLY_TO':'ndiangrace@gmail.com',...Object.fromEntries(readyNames.map(n=>[n,'false']))};
const fingerprints=(bindings)=>digest(JSON.stringify(bindings.map(b=>({name:b.name,type:b.type})).sort((a,b)=>a.name.localeCompare(b.name))));
const normalizeBinding=x=>x.map(binding=>binding.type==='secret_text'||binding.type==='secret_key'?{name:binding.name,type:binding.type}:binding).sort((m,n)=>m.name.localeCompare(n.name));
function metadataEqual(a,b){
 if(a.bindings.length!==41||b.bindings.length!==61||fingerprints(a.bindings)!=='94333757b73b6f9548f2132020f92a3b20bdf353afd5ef3e4517cb3493e2b878'||fingerprints(b.bindings)!=='d7133b9a3c1b2e2bd5e6c3b8c4ee4c74e0e62560db31773cad2f01adeef948d7')throw Error('Version inventory differs');
 const oldNames=new Set(a.bindings.map(x=>x.name));
 if(stable(normalizeBinding(a.bindings))!==stable(normalizeBinding(b.bindings.filter(x=>oldNames.has(x.name)))))throw Error('Existing bindings differ');
 for(const [name,text] of Object.entries(configValues))if(!b.bindings.some(x=>x.name===name&&x.type==='plain_text'&&x.text===text))throw Error('New config differs');
 const ids=['AGREEMENT_SIGNING_MAIL_KEY_ID','AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID'].map(n=>b.bindings.find(x=>x.name===n&&x.type==='plain_text')?.text);if(ids.some(x=>typeof x!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(x))||ids[0]===ids[1]||!secretNames.every(n=>b.bindings.some(x=>x.name===n&&x.type==='secret_text')))throw Error('Signature keys metadata differs');
 for(const k of immutableConfigKeys.filter(k=>k!=='bindings')){const aa=semantics(a,k),bb=semantics(b,k);const norm=x=>k==='compatibility_flags'?[...x].sort():x;if(stable(norm(aa))!==stable(norm(bb)))throw Error('Worker configuration differs');}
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
 if(mode!=='activate')throw Error('Reviewed exact activation only.');
 const account=process.env.CLOUDFLARE_ACCOUNT_ID||'',token=process.env.CLOUDFLARE_API_TOKEN||'';
 const expected=process.env.EXPECTED_CLOUDFLARE_VERSION_ID||'',commit=process.env.EXPECTED_COMMIT||'';
 const privateDir=process.env.OVERLAY_PRIVATE_DIR||'';
 const prior=JSON.parse(fs.readFileSync('.automation/cloudflare-baseline.json','utf8'));
 if(!/^[a-f0-9]{32}$/.test(account)||!token||account.slice(-6)!==prior.cloudflare_account_suffix||prior.worker_name!==worker)throw Error('Cloudflare account does not match reviewed 2BL account.');
 if((!uuid.test(expected)||expected!=='e2293602-1619-4474-aca5-f400b784f615'||!sha.test(commit)||!path.isAbsolute(privateDir)||!path.resolve(privateDir).startsWith(path.resolve(os.tmpdir())+path.sep)&&!path.resolve(privateDir).startsWith(path.resolve(process.env.RUNNER_TEMP||os.tmpdir())+path.sep)))throw Error('Require reviewed Worker UUID, commit, and private temporary path.');
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/qa/signature-production-capable-20261231'||process.env.GITHUB_EVENT_NAME!=='push')throw Error('Protected dedicated release branch only.');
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
 if(last.current!==expected)throw Error('Active deployment does not match reviewed full UUID.');
 const current=await readVersion(expected);
 if(confirmId(current)!==expected)throw Error('Wrong baseline response version UUID.');
 const main=inspectVersion(current);
 const base=moduleBytes(main);
 if(digest(base)!==reviewedBaseSha)throw Error('Live Worker source changed; no candidate or upload attempted.');
 if(current.bindings.length!==41||!['COSER_NATIVE_REGISTRATION_READY','COSER_FULL_EXPORT_READY','COSER_NATIVE_DATE_READY'].every(n=>current.bindings.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='true')))throw Error('Active previous flags differ.');
 phase='CONFIG';const config=await snapshot();

 if(config!=='9b3f10a9479f0f1949ef3db633197fc93ef5055342c5f0440dc975536d67003d')throw Error('Active configuration changed from reviewed digest.');
 phase='STAGED_READ';const candidateId='1b19aeb6-3c0b-4a7e-bf6f-efbc51c86edf';
 const staged=await readVersion(candidateId);
 if(confirmId(staged)!==candidateId||candidateId===expected)throw Error('Unexpected staged version identity.');
 phase='STAGED_CONFIG';metadataEqual(current,staged);if(staged.bindings.length!==61)throw Error('Candidate binding count differs.');
 if(!readyNames.every(n=>staged.bindings.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='false')))throw Error('Staged readiness flags differ.');
 const stagedMain=inspectVersion(staged),patched=moduleBytes(stagedMain),digestCandidate=digest(patched);
 if(digestCandidate!=='c5baa7ea1db5934f6ca0d21b9ff5260b4b58cb011d333731e87332668ed56294'||staged.modules.length!==current.modules.length)throw Error('Staged exact code differs.');
 const syntax=spawnSync(process.execPath,['--check','--input-type=module'],{input:patched,stdio:['pipe','ignore','ignore']});
 if(syntax.status!==0)throw Error('Staged exact code syntax differs.');
 for(const mod of current.modules.filter(x=>x.name!==main.name)){const copy=staged.modules.find(x=>x.name===mod.name);if(!copy||copy.content_type!==mod.content_type||!moduleBytes(copy).equals(moduleBytes(mod)))throw Error('Supplemental module differs.');}
 phase='PRE_ACTIVATION';const still=await deployed();
 if(still.id!==last.id||still.current!==expected||await snapshot()!==config)throw Error('Active Worker state drifted; no activation.');
 console.log(JSON.stringify({stage:'verified before traffic',stagedVersion:candidateId,rollbackVersion:expected,previousDeployment:last.id,sourceSha256:digestCandidate,configDigest:config,previousBindingCount:current.bindings.length,newBindingCount:staged.bindings.length,readyNames}));
 phase='ACTIVATE_ONCE';const dep=await json(scripts+'/deployments','POST',{strategy:'percentage',versions:[{version_id:candidateId,percentage:100}],annotations:{'workers/message':'2BL approved disabled signing runtime, no signing activation '+commit.slice(0,12)}});
 if(!uuid.test(dep?.id||''))throw Error('Activation response missing deployment UUID.');
 phase='VERIFY_ACTIVE';let verified=false;
 for(let i=0;i<6;i++){const after=await deployed();if(after.current===candidateId&&after.id===dep.id){verified=true;break;}if(after.current!==expected)break;await sleep(2000);}
 if(!verified||await snapshot()!==config)throw Error('Activation verification mismatch; use exact rollback under separate authorization.');
 const finalVersion=await readVersion(candidateId);if(confirmId(finalVersion)!==candidateId)throw Error('Active final identity differs.');
 metadataEqual(current,finalVersion);if(finalVersion.bindings.length!==61)throw Error('Active binding count differs.');if(digest(moduleBytes(inspectVersion(finalVersion)))!==digestCandidate)throw Error('Active final source differs.');
 if(!readyNames.every(n=>finalVersion.bindings.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='false')))throw Error('Active final readiness differs.');
 phase='PUBLIC_DISABLED_CAPABILITY';const publicGet=async(action,id)=>{const u=new URL('https://2bl-v7.ndiangrace.workers.dev');u.searchParams.set('action',action);u.searchParams.set('tenant','tuibile');if(id){u.searchParams.set('id',id);u.searchParams.set('sessionId',id)}const r=await fetch(u,{method:'GET',headers:{origin:'https://2b-love.com'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Public read unavailable');const body=await r.json();return {body:body?.data??body,cache:r.headers.get('cache-control')};};
 const capability=await publicGet('agreementSigningCapabilities');if(stable(capability.body)!==stable({ok:true,agreementSigningMineEnabled:false,agreementSigningNativeEnabled:false,agreementSigningNativeBundleEnabled:false})||capability.cache!=='no-store')throw Error('Disabled capabilities differ');
 phase='PUBLIC_SELECTED_AGREEMENTS';const idol=(await publicGet('getSessionAgreement','SES_283ad4d2f6054181845a')).body,coser=(await publicGet('getSessionAgreement','SES_46f5567c897d42a181d6')).body;
 if(idol.title!=='兔彼樂共創活動｜市集攤商參與合約暨管理規範'||idol.version!=='261212'||typeof idol.content!=='string'||!idol.content.trim()||coser.title!=='幻日祭活動規範合約'||coser.version!=='261230-2'||typeof coser.content!=='string'||!coser.content.trim()||digest(idol.content)===digest(coser.content))throw Error('Public selected agreement differs');
 phase='PUBLIC_COSER_READ';const cfg=(await publicGet('coserSettings','SES_46f5567c897d42a181d6')).body;if(cfg.readiness?.nativeRegistration!==true||cfg.readiness?.dateAvailability!==true||cfg.competitionPricing?.solo!==200||cfg.competitionPricing?.duo!==400)throw Error('Prior Coser public readiness/fee differs');
 console.log(JSON.stringify({publicVerification:'disabled capabilities and exact selected session contracts',capabilityFalse:true,idolVersion:idol.version,coserVersion:coser.version,idolBodySha256:digest(idol.content),coserBodySha256:digest(coser.content),distinct:true,priorCoserNative:true,priorCoserDates:true,solo:200,duo:400}));
 console.log(JSON.stringify({stage:'traffic verified',activeVersion:candidateId,activeDeployment:dep.id,activePercentage:100,sourceSha256:digestCandidate,rollbackVersion:expected,configDigest:config,readyNames,verifiedAt:new Date().toISOString()}));
}
main().catch(e=>{console.error('ACTIVATION_STOPPED_VERIFY_CURRENT_BEFORE_RETRY '+phase);process.exitCode=1;});

