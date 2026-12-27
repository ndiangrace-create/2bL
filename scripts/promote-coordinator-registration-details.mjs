import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {getVerifiedSource} from './read-active-2bl.mjs';
import {applyCoordinatorRegistrationDetail} from './coordinator-registration-detail.mjs';
const digest=value=>createHash('sha256').update(value).digest('hex');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const immutableConfigKeys=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const ignoredVersionKeys=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const settingsFields=['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'];
const sortObj=value=>Array.isArray(value)?value.map(sortObj):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortObj(value[key])])):value;
const stable=value=>JSON.stringify(sortObj(value));
const hasContent=value=>value!=null&&(typeof value!=='object'||Object.keys(value).length>0);
const semantics=(x,k)=>x[k]??(['compatibility_flags','bindings','containers','package_dependencies'].includes(k)?[]:undefined);
export function metadataEqual(a,b){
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

export function versionInput(current,patched,commit){
 const original=inspectVersion(current);
 const data={deploy:false,annotations:{'workers/message':'2BL scoped coordinator registration detail '+commit.slice(0,12)}};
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

const fields=async(res)=>{check(res.ok,'Public form unavailable');return res.json()};
const live='https://2bl-v7.ndiangrace.workers.dev/';
const tenant='tuibile',worker='2bl-v7',repo='ndiangrace-create/2bL';
const liveRequest=(args,init={},url=live)=>fetch(url+'?'+new URLSearchParams({...args,tenant,_qa:Date.now()}),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),...init});
async function publicHealth() {
 const ping=await fields(await liveRequest({action:'ping'}));
 check(ping.ok===true&&ping.tenant===tenant,'Public system health check failed');
 const coser=await fields(await liveRequest({action:'coserSettings',sessionId:'SES_46f5567c897d42a181d6'}));
 check(coser.readiness?.receive===true&&coser.competitionPricing?.active===true
   &&coser.competitionPricing.solo===150&&coser.competitionPricing.duo===300,'Existing festival intake or price differs');
 return stable({readiness:coser.readiness,prices:coser.competitionPricing,
   options:['debut','solo','duo','talent','photographer'].map(k=>[k,coser[k]?.open,coser[k]?.limit,coser[k]?.version])});
}
async function verifyDenied(url=live) {
 for(const action of ['sessionCoordinatorRegistrationDetail','sessionCoordinatorRegistrationPhoto']){
  const res=await liveRequest({}, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    action,tenant,sessionId:'fixture-no-record',regId:'fixture-no-record'
  })},url);
  const json=await res.json();
  check([200,403].includes(res.status)&&json.error==='無權限查看本場報名'&&!json.detail&&!json.imageUrl&&!json.link,'Scoped API not present or denial did not match');
 }
}
async function main(){
 const env=process.env, account=env.CLOUDFLARE_ACCOUNT_ID??'',token=env.CLOUDFLARE_API_TOKEN??'',commit=env.GITHUB_SHA??'';
 check(env.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='push'
  &&/^[0-9a-f]{40}$/.test(commit)&&/^[a-f0-9]{32}$/.test(account)&&account.endsWith('925c44')&&token,'Protected release required');
 const plan=JSON.parse(fs.readFileSync('.automation/coordinator-details-deploy-request.json','utf8'));
 check(plan.confirmation==='確認部署：合作主辦本場完整報名明細'&&plan.scope==='coordinator-registration-details-only'&&plan.worker===worker&&plan.tenant===tenant
  &&plan.priorVersion==='39c63cde-4ac0-4f65-a0d8-2f2f28b06ca2'&&plan.priorSha256==='b5630195082f470eb8e25702506a3d2aa0f49c32cc00f0edb6e89e18e326a8ad'
  &&plan.candidateSha256==='d2bcf10cd1ee2f99ce91ffeb673cf2067b366ccef0145236eb1dded0ead51565'
  &&plan.inactiveVersion==='e6106a7e-78de-4dec-bd2e-e3fdac105f67'&&plan.adminSha256===digest(fs.readFileSync('admin.html')),'Reviewed release manifest differs');
 const root='/accounts/'+account+'/workers', script=root+'/scripts/'+worker, route=script+'/deployments';
 let versionPath='',next='';
 const req=async(path,body)=>{
  check(path.startsWith(root+'/'),'Incorrect Worker scope');
  if(body){
   const traffic=path===route&&body.versions?.length===1&&body.versions[0].percentage===100&&next
     &&[next,plan.priorVersion].includes(body.versions[0].version_id);
   check(traffic,'Write outside scoped release');
  }
  const r=await fetch('https://api.cloudflare.com/client/v4'+path,
   {method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!r.ok){const e=Error('Worker release request rejected (HTTP '+r.status+')');e.status=r.status;throw e}
  const j=await r.json();check(j.success===true&&j.result,'Ambiguous provider response; inspect before retry');return j.result;
 };
 const traffic=async()=>{const t=(await req(route)).deployments?.[0];
  check(uuid.test(t?.id??'')&&t.versions?.length===1&&Number(t.versions[0].percentage)===100&&uuid.test(t.versions[0].version_id),'Ambiguous traffic');
  return {id:t.id,version:t.versions[0].version_id}};
 const snapshot=async()=>{
  const [sub,cron,s,domains]=await Promise.all([req(script+'/subdomain'),req(script+'/schedules'),req(script+'/settings'),req(root+'/domains')]);
  return stable([sub.enabled,sub.previews_enabled,(cron.schedules??cron).map(x=>x.cron).sort(),settingsFields.map(k=>s[k]??null),
    domains.filter(d=>String(d.service||d.script||'')===worker).map(d=>d.id).sort()]);
 };
 const initial=await traffic();
 check(initial.version===plan.priorVersion,'Production version moved; verify new baseline before proceeding');
 const {bytes:base}=await getVerifiedSource({get:req,account,expectedVersion:plan.priorVersion,expectedDigest:plan.priorSha256});
 const candidate=Buffer.from(applyCoordinatorRegistrationDetail(base.toString('utf8')));
 check(digest(candidate)===plan.candidateSha256&&spawnSync(process.execPath,['--input-type=module','--check'],{input:candidate}).status===0,'Candidate differs from read-only checked SHA or syntax');
 const info=await req(root+'/workers/'+worker);
 check(info.name===worker&&/^[A-Za-z0-9_-]{1,90}$/.test(info.id??'')&&info.has_assets!==true,'Incorrect Worker identity');
 versionPath=root+'/workers/'+encodeURIComponent(info.id)+'/versions';
 const read=id=>req(versionPath+'/'+id+'?include=modules,sourcemaps');
 const prev=await read(plan.priorVersion),original=inspectVersion(prev);
 check(prev.id===plan.priorVersion&&moduleBytes(original).equals(base),'Baseline module changed');
 const before=await snapshot(),health=await publicHealth();
 check(stable(await traffic())===stable(initial),'Production changed before staging');
 next=plan.inactiveVersion;
 let copied;
 for(let i=0;i<6;i++){try{copied=await read(next);break}catch(e){if(e.status!==404||i===5)throw e;await sleep(1500)}}
 check(copied.id===next&&moduleBytes(inspectVersion(copied)).equals(candidate),'Staged source differs');
 metadataEqual(prev,copied);
 const retained=v=>v.modules.filter(m=>m.name!==original.name).map(m=>[m.name,m.content_type,digest(moduleBytes(m))]).sort();
 check(stable(retained(prev))===stable(retained(copied))&&stable(await traffic())===stable(initial)&&await snapshot()===before,'Other modules or configuration changed. No production traffic was changed.');
 await verifyDenied('https://'+next.slice(0,8)+'-2bl-v7.ndiangrace.workers.dev/');
 console.log(JSON.stringify({verifiedInactive:next,previous:initial.version,candidateSha256:digest(candidate),bindings:'unchanged'}));
 const switchTo=version=>req(route,{strategy:'percentage',versions:[{version_id:version,percentage:100}],annotations:{'workers/message':version===next?'2BL coordinator registration detail only':'2BL coordinator detail rollback'}});
 const apply=await switchTo(next);
 check(uuid.test(apply?.id??''),'Activation unclear; check active traffic before any retry');
 let confirmed=false;
 for(let i=0;i<7;i++){const t=await traffic();if(t.id===apply.id&&t.version===next){confirmed=true;break}check(stable(t)===stable(initial),'Different deployment during activation');await sleep(1500)}
 check(confirmed,'No confirmed traffic switch; inspect before retry');
 let healthy=false,smokeFailure='unknown';
 for(let i=0;i<4;i++){try{check(await publicHealth()===health,'Existing public intake view changed');check(await snapshot()===before,'Protected settings changed');await verifyDenied();healthy=true;break}catch(e){smokeFailure=e.message}await sleep(1800)}
 if(!healthy){
  const t=await traffic();check(t.id===apply.id&&t.version===next,'Newer deployment present; no automatic rollback');
  const undo=await switchTo(initial.version);check(uuid.test(undo?.id??''),'Rollback request not confirmed; inspect active traffic');
  for(let i=0;i<7;i++){const t=await traffic();if(t.id===undo.id&&t.version===initial.version){
   check(await publicHealth()===health,'Old Worker active but intake smoke check differs');
   throw Error('New deployment smoke check: '+smokeFailure+'; prior Worker restored and intake verified');
  }check(t.id===apply.id&&t.version===next,'Traffic changed during rollback');await sleep(1500)}
  throw Error('Rollback not yet verified; inspect traffic');
 }
 const final=await traffic();check(final.id===apply.id&&final.version===next,'Deployment changed after smoke checks');
 console.log(JSON.stringify({liveVersion:next,traffic:100,previousVersion:initial.version,adminSha256:plan.adminSha256,sha256:digest(candidate),intakePreserved:true,unauthorizedDetailAndPhotoDenied:true,productionRegistrationWrites:0}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1});
