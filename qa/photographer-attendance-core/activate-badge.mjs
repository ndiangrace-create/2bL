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
const reviewedBaseSha='c706fb6b1a44e804c2992d1304a8b60ddebba9c9c4f88249105b540b1983916b';
const immutableConfigKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const ignoredVersionKeys=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const settingsFields=['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'];
const sortObj=value=>Array.isArray(value)?value.map(sortObj):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortObj(value[key])])):value;
const stable=value=>JSON.stringify(sortObj(value));
const hasContent=value=>value!=null&&(typeof value!=='object'||Object.keys(value).length>0);
const semantics=(x,k)=>x[k]??(['compatibility_flags','bindings','containers','package_dependencies'].includes(k)?[]:undefined);
let phase='INITIAL';
const readyNames=['AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_NATIVE_READY','AGREEMENT_SIGNING_BUNDLE_CHECKBOX_READY','COSER_DUO_REPRESENTATIVE_SCHEMA_READY','COSER_DUO_REPRESENTATIVE_READY','AGREEMENT_SIGNING_SUBMISSION_CANCEL_READY','AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY','AGREEMENT_SIGNING_NEW_CHECKBOX_READY'];
const reviewedCandidateId='a05e052e-7f67-42f1-8a10-2dbb93e27548'; // Verified inactive exact stage.
const reviewedDisabledId='14c1ccc4-446f-472c-938c-36c520823b84';
const reviewedDbPostflight='c03807a613b6fc7dfccd08a3c4bc2c7e14add5f6c15c9c85234e42188e4ec8fd'; // Supplied only in separately authorized protected activation workflow after actual DB CAS verification.
const reviewedStaticMain='a3c44527c84286f8f2fd0404cf44324a36133542'; // Supplied only after actual public static verification.
const reviewedCandidateSha='5c1d63359c0da686022235b6c925ec3d13a1cfb96ded72a1813d822142043310';
const packedName='AGREEMENT_SIGNING_HELD_RELEASE_CONFIG',packedText=JSON.stringify({schema:'2bl-held-release-v3',...Object.fromEntries(readyNames.map(n=>[n,true]))});
const fingerprint=bindings=>digest(JSON.stringify(bindings.map(x=>({name:x.name,type:x.type})).sort((a,b)=>a.name.localeCompare(b.name))));
const normalizeBinding=x=>x.map(binding=>binding.type==='secret_text'||binding.type==='secret_key'?{name:binding.name,type:binding.type}:binding).sort((m,n)=>m.name.localeCompare(n.name));
function metadataEqual(a,b){
 if(a.bindings.length!==62||b.bindings.length!==62||fingerprint(b.bindings)!=='c30d976dd60600d70bfca179eaf4ccc418f95e7aba3062df9be19aeaa567ef2c'||fingerprint(a.bindings)!=='c30d976dd60600d70bfca179eaf4ccc418f95e7aba3062df9be19aeaa567ef2c')throw Error('Version inventory differs');
 if(readyNames.some(n=>a.bindings.some(x=>x.name===n))||!a.bindings.some(x=>x.name===packedName&&x.type==='plain_text'&&x.text===packedText))throw Error('Unexpected previous packed binding');
 const intended=a.bindings.map(x=>({...x}));
 if(stable(normalizeBinding(intended))!==stable(normalizeBinding(b.bindings)))throw Error('All existing packed readiness unchanged');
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
 if((!uuid.test(expected)||expected!=='d4dc7dbd-a9df-41a9-b96b-4e52b5df7c1b'||(!sha.test(commit)||commit!=='0914fa28e69ff7415ec675c9a38c0d3f0d2bac48')||!path.isAbsolute(privateDir)||!path.resolve(privateDir).startsWith(path.resolve(os.tmpdir())+path.sep)&&!path.resolve(privateDir).startsWith(path.resolve(process.env.RUNNER_TEMP||os.tmpdir())+path.sep)))throw Error('Require reviewed Worker UUID, commit, and private temporary path.');
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/qa/photographer-attendance-core-20261231'||process.env.GITHUB_EVENT_NAME!=='push')throw Error('Protected dedicated release branch only.');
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
 if(last.id!=='25326411-f6ba-4de3-976f-5c5eb1d64602')throw Error('Active deployment ID not reviewed.');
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
 phase='STAGED_CONFIG';metadataEqual(current,staged);if(staged.bindings.length!==62)throw Error('Candidate binding count differs.');
 if(readyNames.some(n=>staged.bindings.some(b=>b.name===n))||!staged.bindings.some(b=>b.name===packedName&&b.type==='plain_text'&&b.text===packedText))throw Error('Staged readiness flags differ.');
 const stagedMain=inspectVersion(staged),patched=moduleBytes(stagedMain),digestCandidate=digest(patched);
 if(digestCandidate!==reviewedCandidateSha||staged.modules.length!==current.modules.length)throw Error('Staged exact code differs.');
 const syntax=spawnSync(process.execPath,['--check','--input-type=module'],{input:patched,stdio:['pipe','ignore','ignore']});
 if(syntax.status!==0)throw Error('Staged exact code syntax differs.');
 for(const mod of current.modules.filter(x=>x.name!==main.name)){const copy=staged.modules.find(x=>x.name===mod.name);if(!copy||copy.content_type!==mod.content_type||!moduleBytes(copy).equals(moduleBytes(mod)))throw Error('Supplemental module differs.');}
 phase='VERIFY_PUBLIC_STATIC';const staticPins={"admin.html":"581ca6e96500377bbf042bf501065f5c507acc95","attendance-roster.mjs":"0d710c1cda7b44aaca8d24c490395a1d0484cf91","coser-export.mjs":"5c38e9fa99fb9e469c832362e01acf15a7b68328","coser-staff-ui.mjs":"00bfa02a4deef54f8fe6f5cae5cf07d55ef587a1","index.html":"4d84ded1fb8aced4b17fff04f428410bd9c8f396","onsite.html":"74bd347227d5142d784a3770b972a97cb11ba3c4","submission-review-ui.mjs":"fccc517cf530b8921c57620d43d85f10b3cdecb8"};
 await Promise.all(Object.entries(staticPins).map(async([file,expected])=>{const u=new URL(file,'https://2b-love.com/');u.searchParams.set('_release',reviewedStaticMain.slice(0,12));const r=await fetch(u,{method:'GET',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok||new URL(r.url).origin!=='https://2b-love.com')throw Error('Public static unavailable');const bytes=Buffer.from(await r.arrayBuffer());const hash=crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+bytes.length),Buffer.from([0])])).update(bytes).digest('hex');if(hash!==expected)throw Error('Public static exact bytes differ');}));
 const publicGet=async(action,id)=>{const u=new URL('https://2bl-v7.ndiangrace.workers.dev');u.searchParams.set('action',action);u.searchParams.set('tenant','tuibile');if(id){u.searchParams.set('id',id);u.searchParams.set('sessionId',id)}const r=await fetch(u,{method:'GET',headers:{origin:'https://2b-love.com'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Public read unavailable');const body=await r.json();return {body:body?.data??body,cache:r.headers.get('cache-control')};};
 phase='PRE_PUBLIC_PHOTO_CLOSED';const beforePhoto=(await publicGet('coserSettings','SES_46f5567c897d42a181d6')).body;if(beforePhoto.photographer?.open!==false||beforePhoto.photographer?.version!=='0f7fcb1e-ccb2-4983-8dbb-5ccf83a31744'||beforePhoto.readiness?.photographerAttendanceRegistrationEnabled===true||beforePhoto.readiness?.duoRepresentativeRegistrationEnabled!==true||beforePhoto.readiness?.nativeRegistration!==true||beforePhoto.readiness?.dateAvailability!==true||!['solo','duo','talent','debut'].every(k=>beforePhoto[k]?.open===true)||beforePhoto.competitionPricing?.solo!==200||beforePhoto.competitionPricing?.duo!==400)throw Error('Before traffic: public photographer must remain closed and prior forms ready.');
 phase='PRE_ACTIVATION';const still=await deployed();
 if(still.id!==last.id||still.current!==expected||await snapshot()!==config)throw Error('Active Worker state drifted; no activation.');
 console.log(JSON.stringify({stage:'verified before traffic',stagedVersion:candidateId,rollbackVersion:expected,previousDeployment:last.id,sourceSha256:digestCandidate,configDigest:config,previousBindingCount:current.bindings.length,newBindingCount:staged.bindings.length,readyNames,verifiedDbPostflight:reviewedDbPostflight,verifiedStaticMain:reviewedStaticMain}));
 phase='ACTIVATE_ONCE';const dep=await json(scripts+'/deployments','POST',{strategy:'percentage',versions:[{version_id:candidateId,percentage:100}],annotations:{'workers/message':'2BL approved private photographer badge '+commit.slice(0,12)}});
 if(!uuid.test(dep?.id||''))throw Error('Activation response missing deployment UUID.');
 phase='VERIFY_ACTIVE';let verified=false;
 for(let i=0;i<6;i++){const after=await deployed();if(after.current===candidateId&&after.id===dep.id){verified=true;break;}if(after.current!==expected)break;await sleep(2000);}
 if(!verified||await snapshot()!==config)throw Error('Activation verification mismatch; inspect actual active version and new evidence. Never automatically reactivate any prior version.');
 const finalVersion=await readVersion(candidateId);if(confirmId(finalVersion)!==candidateId)throw Error('Active final identity differs.');
 metadataEqual(current,finalVersion);if(finalVersion.bindings.length!==62)throw Error('Active binding count differs.');if(digest(moduleBytes(inspectVersion(finalVersion)))!==digestCandidate)throw Error('Active final source differs.');
 if(readyNames.some(n=>finalVersion.bindings.some(b=>b.name===n))||!finalVersion.bindings.some(b=>b.name===packedName&&b.type==='plain_text'&&b.text===packedText))throw Error('Active final readiness differs.');
 phase='PUBLIC_ENABLED_CAPABILITY';
 let enabled=false;for(let i=0;i<8;i++){try{const x=await publicGet('agreementSigningCapabilities');if(stable(x.body)===stable({ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true,agreementSigningSubmissionHoldCoserEnabled:false,agreementSigningSubmissionHoldNativeEnabled:false,agreementSigningSubmissionHoldBundleEnabled:false,agreementSigningBundleCheckboxEnabled:true,agreementSigningNativeCheckboxEnabled:true,agreementSigningCoserCheckboxEnabled:true,agreementSigningExistingCheckboxEnabled:false,agreementSigningSubmissionHoldCoserUnavailable:false})&&x.cache==='no-store'){enabled=true;break;}}catch{}await sleep(2500);}if(!enabled)throw Error('Enabled capabilities unavailable; inspect actual active version before any retry.');
 phase='PUBLIC_SELECTED_AGREEMENTS';const idol=(await publicGet('getSessionAgreement','SES_283ad4d2f6054181845a')).body,coser=(await publicGet('getSessionAgreement','SES_46f5567c897d42a181d6')).body;
 if(idol.title!=='兔彼樂共創活動｜市集攤商參與合約暨管理規範'||idol.version!=='261212'||typeof idol.content!=='string'||!idol.content.trim()||coser.title!=='幻日祭活動規範合約'||coser.version!=='261231-1'||digest(coser.content)!=='5cd6704e9e1b7257c1b1212372a99b145b9eea0fb3f2edaabfeb845b4a6c1372'||typeof coser.content!=='string'||!coser.content.trim()||digest(idol.content)===digest(coser.content))throw Error('Public selected agreement differs');
 phase='PUBLIC_ALL_OPEN_CONTRACTS';const expectedVendorIds=['SES_2a3b25f33d1c4419a8c9','SES_5c1f464a6844423b9bc3','SES_283ad4d2f6054181845a','SES_81b3d68384cb4711918a','SES_35bbf878ba6f4e81919c','SES_bf847a1e79114d31a87d'];const venueChecks=await Promise.all(expectedVendorIds.map(async id=>{const a=(await publicGet('getSessionAgreement',id)).body,s=(await publicGet('getSession',id)).body;if(s.id!==id||a.agreementRequired!==true||a.version!=='261212'||digest(a.content)!=='59348cbef2c9636284567f63b9c59e3de548f77c7f86dcea4ec531679c5f04f0')throw Error('Prior market contract differs');return {id,registrationOpen:s.registrationOpen===true};}));const coop=(await publicGet('getSessionAgreement','SES_7215e5f643bd40e49665')).body;if(coop.agreementRequired!==false)throw Error('Cooperation agreement policy differs');console.log(JSON.stringify({publicMarketChecks:venueChecks,cooperationRequired:false}));
 phase='PUBLIC_COSER_READ';const cfg=(await publicGet('coserSettings','SES_46f5567c897d42a181d6')).body;if(cfg.readiness?.nativeRegistration!==true||cfg.readiness?.dateAvailability!==true||cfg.readiness?.duoRepresentativeRegistrationEnabled!==true||cfg.readiness?.photographerAttendanceRegistrationEnabled!==false||cfg.photographer?.open!==false||cfg.photographer?.version!=='0f7fcb1e-ccb2-4983-8dbb-5ccf83a31744'||!['solo','duo','talent','debut'].every(k=>cfg[k]?.open===true&&typeof cfg[k]?.rule==='string'&&cfg[k].rule.includes('【幻日祭活動規範合約｜261231-1】'))||cfg.competitionPricing?.solo!==200||cfg.competitionPricing?.duo!==400)throw Error('Prior Coser public readiness/fee differs');
 console.log(JSON.stringify({publicVerification:'enabled verified capabilities and exact selected session contracts',capabilityTrue:true,idolVersion:idol.version,coserVersion:coser.version,idolBodySha256:digest(idol.content),coserBodySha256:digest(coser.content),distinct:true,priorCoserNative:true,priorCoserDates:true,solo:200,duo:400}));
 console.log(JSON.stringify({stage:'traffic verified',activeVersion:candidateId,activeDeployment:dep.id,activePercentage:100,sourceSha256:digestCandidate,rollbackVersion:expected,configDigest:config,readyNames,verifiedAt:new Date().toISOString()}));
}
main().catch(e=>{console.error('ACTIVATION_STOPPED_VERIFY_CURRENT_BEFORE_RETRY '+phase);process.exitCode=1;});

