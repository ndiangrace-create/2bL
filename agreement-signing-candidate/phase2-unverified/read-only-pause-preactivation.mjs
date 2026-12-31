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
const reviewedBaseSha='90059e0d37b02846b602282cf93f4aa9c39bc31f2cf8be810da38ea38bbf7321';
const immutableConfigKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const ignoredVersionKeys=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const settingsFields=['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'];
const sortObj=value=>Array.isArray(value)?value.map(sortObj):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortObj(value[key])])):value;
const stable=value=>JSON.stringify(sortObj(value));
const hasContent=value=>value!=null&&(typeof value!=='object'||Object.keys(value).length>0);
const semantics=(x,k)=>x[k]??(['compatibility_flags','bindings','containers','package_dependencies'].includes(k)?[]:undefined);
let phase='INITIAL';
const readyNames=['AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_NATIVE_READY','AGREEMENT_SIGNING_BUNDLE_CHECKBOX_READY','COSER_DUO_REPRESENTATIVE_SCHEMA_READY','COSER_DUO_REPRESENTATIVE_READY','AGREEMENT_SIGNING_SUBMISSION_CANCEL_READY','AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY','AGREEMENT_SIGNING_NEW_CHECKBOX_READY'];
const reviewedCandidateId='e4357585-7ed9-4a1b-8039-fdd6f2803c52'; // Verified inactive CI 52903251329.
const reviewedDisabledId='14c1ccc4-446f-472c-938c-36c520823b84';
const reviewedDbPostflight=process.env.VERIFIED_DB_ACTIVATION_RECEIPT||''; // Supplied only in separately authorized protected activation workflow after actual DB CAS verification.
const reviewedStaticMain=process.env.VERIFIED_STATIC_MAIN||''; // Supplied only after actual public static verification.
const reviewedCandidateSha='f4814d82c785eb3a918c8e6682b85b43091c5c6e66ed9991316381010e23fd33';
const packedName='AGREEMENT_SIGNING_HELD_RELEASE_CONFIG',packedText=JSON.stringify({schema:'2bl-held-release-v3',...Object.fromEntries(readyNames.map(n=>[n,true]))});
const fingerprint=bindings=>digest(JSON.stringify(bindings.map(x=>({name:x.name,type:x.type})).sort((a,b)=>a.name.localeCompare(b.name))));
const normalizeBinding=x=>x.map(binding=>binding.type==='secret_text'||binding.type==='secret_key'?{name:binding.name,type:binding.type}:binding).sort((m,n)=>m.name.localeCompare(n.name));
function metadataEqual(a,b){
 if(a.bindings.length!==62||b.bindings.length!==62||fingerprint(b.bindings)!=='c30d976dd60600d70bfca179eaf4ccc418f95e7aba3062df9be19aeaa567ef2c'||fingerprint(a.bindings)!=='c30d976dd60600d70bfca179eaf4ccc418f95e7aba3062df9be19aeaa567ef2c')throw Error('Version inventory differs');
 if(readyNames.some(n=>a.bindings.some(x=>x.name===n))||!a.bindings.some(x=>x.name===packedName&&x.type==='plain_text'&&x.text===JSON.stringify({schema:'2bl-held-release-v2',...Object.fromEntries(readyNames.slice(0,-1).map(n=>[n,true]))})))throw Error('Unexpected previous packed binding');
 const intended=a.bindings.map(x=>x.name===packedName?{...x,text:packedText}:{...x});
 if(stable(normalizeBinding(intended))!==stable(normalizeBinding(b.bindings)))throw Error('Only one exact packed readiness config permitted');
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
 if(mode!=='activate'||!uuid.test(reviewedCandidateId)||process.env.EXPLICIT_HELD_ACTIVATION_APPROVAL!==reviewedCandidateId||!(/^[a-f0-9]{64}$/.test(reviewedDbPostflight))||process.env.VERIFIED_DB_ACTIVATION_RECEIPT!==reviewedDbPostflight||!sha.test(reviewedStaticMain)||process.env.VERIFIED_STATIC_MAIN!==reviewedStaticMain)throw Error('Reviewed exact enabled UUID and explicit DB postflight approval required.');
 const account=process.env.CLOUDFLARE_ACCOUNT_ID||'',token=process.env.CLOUDFLARE_API_TOKEN||'';
 const expected=process.env.EXPECTED_CLOUDFLARE_VERSION_ID||'',commit=process.env.EXPECTED_COMMIT||'';
 const privateDir=process.env.OVERLAY_PRIVATE_DIR||'';
 const prior=JSON.parse(fs.readFileSync('.automation/cloudflare-baseline.json','utf8'));
 if(!/^[a-f0-9]{32}$/.test(account)||!token||account.slice(-6)!==prior.cloudflare_account_suffix||prior.worker_name!==worker)throw Error('Cloudflare account does not match reviewed 2BL account.');
 if((!uuid.test(expected)||expected!=='e8d3f46e-30d0-4e27-a29d-78709c28d0c2'||(!sha.test(commit)||commit!=='487adce25a8eec07d5610575cb7e6d23dc09c9b7')||!path.isAbsolute(privateDir)||!path.resolve(privateDir).startsWith(path.resolve(os.tmpdir())+path.sep)&&!path.resolve(privateDir).startsWith(path.resolve(process.env.RUNNER_TEMP||os.tmpdir())+path.sep)))throw Error('Require reviewed Worker UUID, commit, and private temporary path.');
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/qa/temporarily-pause-handwriting-20261231'||process.env.GITHUB_EVENT_NAME!=='push')throw Error('Protected dedicated release branch only.');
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
 if(last.id!=='9d2e9cd0-ed1c-441d-bffc-7c27d0f4f7fe')throw Error('Active deployment ID not reviewed.');
 if(last.current!==expected)throw Error('Active deployment does not match reviewed full UUID.');
 const current=await readVersion(expected);
 if(confirmId(current)!==expected)throw Error('Wrong baseline response version UUID.');
 const main=inspectVersion(current);
 const base=moduleBytes(main);
 if(digest(base)!==reviewedBaseSha)throw Error('Live Worker source changed; no candidate or upload attempted.');
 if(current.bindings.length!==62||!['COSER_NATIVE_REGISTRATION_READY','COSER_FULL_EXPORT_READY','COSER_NATIVE_DATE_READY'].every(n=>current.bindings.some(b=>b.name===n&&b.type==='plain_text'&&b.text==='true')))throw Error('Active previous flags differ.');
 phase='CONFIG';const config=await snapshot();

 if(config!=='9b3f10a9479f0f1949ef3db633197fc93ef5055342c5f0440dc975536d67003d')throw Error('Active configuration changed from reviewed digest.');
 phase='STAGED_READ';const candidateId=reviewedCandidateId;
 const staged=await readVersion(candidateId);
 if(confirmId(staged)!==candidateId||candidateId===expected)throw Error('Unexpected staged version identity.');
 phase='DISABLED_REFERENCE';const disabled=await readVersion(reviewedDisabledId),disabledText=JSON.stringify({schema:'2bl-held-release-v3',...Object.fromEntries(readyNames.map(n=>[n,n!=='AGREEMENT_SIGNING_NEW_CHECKBOX_READY']))});
 if(confirmId(disabled)!==reviewedDisabledId||disabled.bindings.length!==62||fingerprint(disabled.bindings)!=='c30d976dd60600d70bfca179eaf4ccc418f95e7aba3062df9be19aeaa567ef2c'||digest(moduleBytes(inspectVersion(disabled)))!==reviewedCandidateSha||!disabled.bindings.some(b=>b.name===packedName&&b.type==='plain_text'&&b.text===disabledText))throw Error('Exact inactive disabled reference differs');
 phase='STAGED_CONFIG';metadataEqual(current,staged);if(staged.bindings.length!==62)throw Error('Candidate binding count differs.');
 if(readyNames.some(n=>staged.bindings.some(b=>b.name===n))||!staged.bindings.some(b=>b.name===packedName&&b.type==='plain_text'&&b.text===packedText))throw Error('Staged readiness flags differ.');
 const stagedMain=inspectVersion(staged),patched=moduleBytes(stagedMain),digestCandidate=digest(patched);
 if(digestCandidate!==reviewedCandidateSha||staged.modules.length!==current.modules.length)throw Error('Staged exact code differs.');
 const syntax=spawnSync(process.execPath,['--check','--input-type=module'],{input:patched,stdio:['pipe','ignore','ignore']});
 if(syntax.status!==0)throw Error('Staged exact code syntax differs.');
 for(const mod of current.modules.filter(x=>x.name!==main.name)){const copy=staged.modules.find(x=>x.name===mod.name);if(!copy||copy.content_type!==mod.content_type||!moduleBytes(copy).equals(moduleBytes(mod)))throw Error('Supplemental module differs.');}
 phase='VERIFY_PUBLIC_STATIC';const staticPins={'index.html':'cf941ed0622887eaddb1459703aaf4c86f89519f','admin.html':'73f195b3a9e1c4f422f4e4691b5d649dbb4dbfb7','submission-review-ui.mjs':'e037f1c8fed811ed429e926ac9348ac909daaacd','coser-staff-ui.mjs':'9a463ac297cbd8ebcbbaea358ad803c3865f4d7b','attendance-roster.mjs':'0d710c1cda7b44aaca8d24c490395a1d0484cf91','coser-export.mjs':'8b61140e7d3348cf6c5be9e856a981a24089723d'};
 await Promise.all(Object.entries(staticPins).map(async([file,expected])=>{const u=new URL(file,'https://2b-love.com/');u.searchParams.set('_release',reviewedStaticMain.slice(0,12));const r=await fetch(u,{method:'GET',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok||new URL(r.url).origin!=='https://2b-love.com')throw Error('Public static unavailable');const bytes=Buffer.from(await r.arrayBuffer());const hash=crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+bytes.length),Buffer.from([0])])).update(bytes).digest('hex');if(hash!==expected)throw Error('Public static exact bytes differ');}));
 phase='PRE_ACTIVATION_READ_ONLY';const still=await deployed();const second=await snapshot();if(still.id!==last.id||still.current!==expected||second!==config)throw Error('Active differs');console.log(JSON.stringify({readOnly:true,activeVersion:still.current,activeDeployment:still.id,configDigest:second,exactOldAndCandidateAndStatic:true}));
}

main().catch(e=>{console.error('ACTIVATION_STOPPED_VERIFY_CURRENT_BEFORE_RETRY '+phase);process.exitCode=1;});

