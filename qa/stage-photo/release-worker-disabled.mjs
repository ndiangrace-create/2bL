// Guarded inactive staging only. Run after all exact private CI tests pass and DB migration
// installed with readiness disabled. Explicit activation is a separate approved step.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const {CLOUDFLARE_ACCOUNT_ID:a,CLOUDFLARE_API_TOKEN:t,GITHUB_REPOSITORY:repo,GITHUB_REF:ref}=process.env;
const BASE='d9580975-57b9-4ca5-b5aa-7881d1b74db6',BASE_SHA='99139e8d0c2327a50f39fbb518eea75b1031e28ac7fc9ab6c793205ca3df7398',CANDIDATE_SHA='1dbdb65bf08767708cdd528a1fd880f91e80d922f223a3c65b99a3b9e2e3e54b';
const check=(v,msg)=>{if(!v)throw Error(msg)},digest=b=>createHash('sha256').update(b).digest('hex');
const order=x=>Array.isArray(x)?x.map(order):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,order(x[k])])):x;
const stable=x=>JSON.stringify(order(x));
check(repo==='ndiangrace-create/2bL'&&ref==='refs/heads/qa/stage-photo-worker-release-20270101'&&/^[a-f0-9]{32}$/.test(a||'')&&a.endsWith('925c44')&&t,'scope');
const route='/accounts/'+a+'/workers';
let writeAllowed='',deployAllowed=false,attempted=false,stagedId='';
async function cf(path,body){
 check(path.startsWith(route+'/'),'outside worker scope');
 if(body)check((path===writeAllowed&&body.deploy===false)||(deployAllowed&&path===route+'/scripts/2bl-v7/deployments'&&body.strategy==='percentage'&&body.versions?.length===1&&body.versions[0].percentage===100&&[BASE,stagedId].includes(body.versions[0].version_id)),'write scope');
 const r=await fetch('https://api.cloudflare.com/client/v4'+path,{method:body?'POST':'GET',redirect:'error',headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
 const j=await r.json().catch(()=>null);
 if(!r.ok||j?.success!==true)throw Error('provider HTTP '+r.status);
 return j.result;
}
async function active(){
 const arr=(await cf(route+'/scripts/2bl-v7/deployments')).deployments[0].versions;
 check(arr.length===1&&Number(arr[0].percentage)===100,'unexpected active traffic');
 return arr[0].version_id;
}
const configKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const secret=b=>['secret_text','secret_key'].includes(b.type);
const normalize=(v,k)=>k==='bindings'?[...v.bindings].sort((x,y)=>x.name.localeCompare(y.name)).map(b=>secret(b)?{name:b.name,type:b.type}:b):k==='compatibility_flags'?[...(v[k]||[])].sort():v[k]??null;
const allowedMeta=new Set([...configKeys,'id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
function moduleOf(v){
 check(v.modules?.length===1&&v.modules[0].name===v.main_module&&v.modules[0].content_type==='application/javascript+module','unknown code inventory');
 check(!['assets','migrations','migration_tag','containers'].some(k=>v[k]&&Object.keys(v[k]).length>0),'asset/config migration not supported');
 check(!Object.keys(v).some(k=>!allowedMeta.has(k)&&v[k]!=null&&(!Array.isArray(v[k])||v[k].length)),'unknown provider field');
 return Buffer.from(v.modules[0].content_base64,'base64');
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function verifyPublic(expectCandidate=false){
 const url=new URL('https://2bl-v7.ndiangrace.workers.dev/');
 url.searchParams.set('action','coserSettings');url.searchParams.set('tenant','tuibile');url.searchParams.set('sessionId','SES_46f5567c897d42a181d6');url.searchParams.set('_t',String(Date.now()));
 const r=await fetch(url,{headers:{Origin:'https://2b-love.com'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('public settings HTTP '+r.status);
 const data=await r.json(),d=data?.data??data,kinds=['solo','duo','talent','debut','photographer'];
 const ready=d?.readiness,oldVersions={solo:'fa4c0399-9288-44ed-948e-bb2773a250b9',duo:'6e22b3d3-051b-49da-9a88-b96b41d9351f',talent:'174f6e30-3794-4cd4-8767-8e2637a183ae',debut:'e4e5cd3c-c045-4580-8bb9-9f6b523dd043',photographer:'0f7fcb1e-ccb2-4983-8dbb-5ccf83a31744'};
 check(ready?.nativeRegistration===true&&ready?.duoRepresentativeRegistrationEnabled===true&&ready?.photographerAttendanceRegistrationEnabled===true&&ready?.stagePhotoUploadV1!==true&&(!expectCandidate||ready.stagePhotoUploadV1===false)&&kinds.every(k=>d[k]?.open===true&&d[k].version===oldVersions[k]),'public settings readiness mismatch');
 const projected={kinds:kinds.map(k=>[k,d[k].open,d[k].limit,d[k].used,d[k].version,d[k].availableDates]),price:d.competitionPricing,ready:Object.fromEntries(Object.entries(ready).filter(([k])=>k!=='stagePhotoUploadV1'))};
 // counts may change naturally while users register: compare immutable published config, not used counts.
 projected.kinds=projected.kinds.map(([k,o,l,_u,v,dates])=>[k,o,l,v,dates]);return projected;
}
async function rosterDenied(){
 const r=await fetch('https://2bl-v7.ndiangrace.workers.dev/?action=getRosterForIntegration&tenant=tuibile',{redirect:'error',signal:AbortSignal.timeout(15000)});
 check(r.status===403&&await r.text()==='{"error":"denied"}','public no-key rejection changed');
}
const deploy=async id=>{deployAllowed=true;try{return await cf(route+'/scripts/2bl-v7/deployments',{strategy:'percentage',versions:[{version_id:id,percentage:100}],annotations:{'workers/message':'2BL stage photos '+(id===BASE?'rollback':'disabled-ready')}});}finally{deployAllowed=false;}};
async function waitFor(id){for(let i=0;i<10;i++){if(await active()===id)return;await pause(2000);}throw Error('activation propagation timeout');}
try{
 check(await active()===BASE,'baseline changed');
 const baselinePublic=await verifyPublic();await rosterDenied();
 const worker=await cf(route+'/workers/2bl-v7');check(worker.name==='2bl-v7'&&worker.id,'worker scope');
 const path=route+'/workers/'+encodeURIComponent(worker.id)+'/versions',read=id=>cf(path+'/'+id+'?include=modules,sourcemaps');
 const old=await read(BASE);check(old.id===BASE&&digest(moduleOf(old))===BASE_SHA,'unexpected module');
 const modified=readFileSync(process.argv[2]);check(digest(modified)===CANDIDATE_SHA,'unexpected candidate digest');
 check(old.bindings.length===63&&new Set(old.bindings.map(b=>b.name)).size===63&&old.bindings.some(b=>b.name==='ROSTER_INTEGRATION_KEY'&&b.type==='secret_text'),'bindings changed');
 const input={deploy:false,annotations:{'workers/message':'2BL photo upload disabled-ready candidate'}};
 for(const k of configKeys)if(old[k]!==undefined)input[k]=old[k];
 input.bindings=old.bindings.map(b=>secret(b)?{name:b.name,type:'inherit',version_id:BASE}:b);
 input.modules=[{...old.modules[0],content_base64:modified.toString('base64')}];
 const allowed=new Set(['secret_text','secret_key','plain_text','ai','json','d1']);
 check(old.bindings.every(b=>allowed.has(b.type)||b.name==='FRIENDLY_APPLICATION_LIMITER'&&['ratelimit','rate_limit'].includes(b.type)&&String(b.namespace_id)==='29120731'&&b.simple?.limit===12&&b.simple?.period===60),'unknown binding');
 check(await active()===BASE,'baseline changed');
 writeAllowed=path;const result=await cf(path,input);writeAllowed='';
 check(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(result.id||'')&&result.id!==BASE,'no staged id');
 const next=await read(result.id);check(next.id===result.id&&digest(moduleOf(next))===CANDIDATE_SHA,'candidate read-back mismatch');
 for(const k of configKeys)check(stable(normalize(next,k))===stable(normalize(old,k)),'metadata mismatch '+k);
 check(await active()===BASE,'activation unexpectedly changed');
 console.log('STAGED inactive version',result.id,'digest',CANDIDATE_SHA,'base remains',BASE);
 stagedId=result.id;await verifyPublic();check(await active()===BASE,'baseline changed before activation');attempted=true;await deploy(stagedId);await waitFor(stagedId);
 let passed=false;for(let i=0;i<6;i++){try{check(stable(await verifyPublic(true))===stable(baselinePublic),'public settings changed while photo flag disabled');await rosterDenied();passed=true;break;}catch{await pause(3000);}}
 check(passed,'disabled public post-deploy verification failed');check(await active()===stagedId,'unexpected active traffic after verify');console.log('ACTIVE DISABLED PHOTO',stagedId,CANDIDATE_SHA,'PUBLIC OLD FLOW AND NO-KEY GUARD VERIFIED');
}catch(e){if(attempted){try{if(await active()===stagedId){await deploy(BASE);await waitFor(BASE);}console.log('ROLLBACK observed active',await active());}catch{console.log('ROLLBACK NEEDS MANUAL CHECK');}}console.error('STAGING_STOPPED',/^(provider HTTP|baseline|metadata mismatch|unknown|bindings changed|unexpected|worker scope|candidate read-back|activation unexpectedly changed|no staged id|asset.config)/.test(e.message)?e.message:'bounded');process.exitCode=1;}
