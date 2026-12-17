import { createHash } from 'node:crypto';

const fields=['bindings','cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const responseMeta=new Set(['id','number','author_id','author_email','annotations','env','modules','created_on','modified_on','metadata','source','startup_time_ms','urls','assets','migrations','migration_tag','deploy','status','exports_reconciliation']);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha=x=>createHash('sha256').update(x).digest('hex');
const check=(x,msg)=>{if(!x)throw Error(msg);};
const nonempty=x=>x!=null&&(typeof x!=='object'||Object.keys(x).length>0);
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const stable=x=>JSON.stringify(ordered(x));
const bytes=m=>Buffer.from(m.content_base64,'base64');
const executable=m=>/javascript|ecmascript/i.test(m?.content_type||'')||/\.(?:mjs|cjs|js)$/i.test(m?.name||'');
function inspect(v,id){
 check(v?.id===id&&uuid.test(id)&&Array.isArray(v.modules)&&v.modules.length>0,'Unknown version record');
 const names=v.modules.map(m=>m.name);
 check(names.every(n=>typeof n==='string'&&n)&&new Set(names).size===names.length,'Ambiguous modules');
 check(v.modules.every(m=>typeof m.content_base64==='string'&&m.content_base64.length>0),'Missing module content');
 const js=v.modules.filter(executable);
 check(js.length===1&&js[0].name===v.main_module&&js[0].content_type==='application/javascript+module','Unexpected executable inventory');
 check(!v.modules.some(m=>/(?:source.?map|\.map$)/i.test(m.name)),'Source map needs paired update');
 check(![v.assets,v.migrations,v.migration_tag,v.containers].some(nonempty),'Unexpected assets, migrations or containers');
 check(!Object.keys(v).some(k=>!responseMeta.has(k)&&!fields.includes(k)&&nonempty(v[k])),'Unknown provider settings');
 return js[0];
}
function settings(v){
 return Object.fromEntries(fields.map(k=>[k,k==='bindings'?(v[k]??[]).map(b=>b.type==='secret_text'||b.type==='secret_key'?{name:b.name,type:b.type}:b).sort((a,b)=>a.name.localeCompare(b.name)):v[k]??(['compatibility_flags','containers','package_dependencies'].includes(k)?[]:null)]));
}
function withInheritedBindings(v,allowNativeClosed=false){
 check(Array.isArray(v.bindings)&&v.bindings.length>0,'Missing binding inventory');
 check(new Set(v.bindings.map(x=>x.name)).size===v.bindings.length,'Duplicate bindings');
 return v.bindings.map(b=>{
  check(/^[A-Za-z0-9_]{1,128}$/.test(b.name)&&(!b.name.startsWith('COSER_')||(allowNativeClosed&&['COSER_NATIVE_MODE','COSER_APPROVED_SESSION'].includes(b.name))),'Unexpected binding name or Coser enabled');
  check(['secret_text','secret_key','plain_text','ai','json'].includes(b.type)||(b.name==='FRIENDLY_APPLICATION_LIMITER'&&['ratelimit','rate_limit'].includes(b.type)&&String(b.namespace_id)==='29120731'&&b.simple?.limit===12&&b.simple?.period===60),'Unreviewed binding');
  return ['secret_text','secret_key'].includes(b.type)?{name:b.name,type:'inherit',version_id:v.id}:b;
 });
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function stageInactive({get,createVersion,account,expectedVersion,expectedHash,candidate,commit,adminOnly=false,organizerSettings=false}){
 check(/^[a-f0-9]{32}$/.test(account)&&uuid.test(expectedVersion)&&/^[a-f0-9]{64}$/.test(expectedHash)&&/^[a-f0-9]{40}$/.test(commit),'Invalid version pin');
 check(Buffer.isBuffer(candidate)&&candidate.length>0&&candidate.length<5e6,'Candidate module size invalid');
 const worker='2bl-v7',root='/accounts/'+account+'/workers';
 const deployments=root+'/scripts/'+worker+'/deployments';
 async function active(){
  const d=(await get(deployments)).deployments?.[0];
  check(d?.id&&d.versions?.length===1&&d.versions[0].version_id===expectedVersion&&Number(d.versions[0].percentage)===100,'Stop: active deployment changed');
  return d.id;
 }
 async function publicSettingsFingerprint(){
  const [subdomain,triggers,a]=await Promise.all([
    get(root+'/scripts/'+worker+'/subdomain'),get(root+'/scripts/'+worker+'/schedules'),get(root+'/scripts/'+worker+'/settings')
  ]);
  // Omit dynamic creation timestamps; preserve only relevant config digests in memory.
  return stable([subdomain,triggers.schedules??triggers,Object.fromEntries(['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'].map(k=>[k,a[k]??null]))]);
 }
 const previous=await active();
 const service=await get(root+'/workers/'+worker);
 check(service.name===worker&&/^[A-Za-z0-9_-]{1,90}$/.test(service.id||'')&&service.has_assets!==true,'Worker identity or asset config differs');
 const path=root+'/workers/'+encodeURIComponent(service.id)+'/versions';
 const read=v=>get(path+'/'+v+'?include=modules,sourcemaps');
 const prev=await read(expectedVersion);
 const entry=inspect(prev,expectedVersion);
 check(sha(bytes(entry))===expectedHash&&!bytes(entry).equals(candidate),'Unexpected baseline or unchanged executable');
 const conf=await publicSettingsFingerprint();
 const body={deploy:false,annotations:{'workers/message':'2BL Coser closed candidate '+commit.slice(0,12)}};
 for(const k of fields)if(prev[k]!==undefined)body[k]=prev[k];
 if(organizerSettings){
  check(!adminOnly&&expectedVersion==='0303a796-7b0b-432f-a743-741f0b355e54'&&expectedHash==='09a75ab9126f9afdcb5af4211a92c3620b2470277153388020d26373761c5ace','Organizer settings must retain the reviewed closed Worker');
  const current=prev.bindings.filter(x=>x.name.startsWith('COSER_')).map(({name,type,text})=>({name,type,text})).sort((a,b)=>a.name.localeCompare(b.name));
  check(stable(current)===stable([{name:'COSER_APPROVED_SESSION',type:'plain_text',text:'SES_46f5567c897d42a181d6'},{name:'COSER_NATIVE_MODE',type:'plain_text',text:'configured'}]),'Organizer settings stage cannot accept public readiness secrets');
 }
 body.bindings=withInheritedBindings(prev,organizerSettings);
 const approvedExtras=adminOnly?[
  {type:'plain_text',name:'COSER_NATIVE_MODE',text:'configured'},
  {type:'plain_text',name:'COSER_APPROVED_SESSION',text:'SES_46f5567c897d42a181d6'}
 ]:[];
 body.bindings.push(...approvedExtras);
 body.modules=prev.modules.map(m=>m.name===entry.name?{...m,content_base64:candidate.toString('base64')}:m);
 check(await active()===previous&&await publicSettingsFingerprint()===conf,'Production changed before stage');
 // The injected client must restrict writes to this exact version-create endpoint. Never write /deployments.
 const answer=await createVersion(path,body);
 check(uuid.test(answer?.id||'')&&answer.id!==expectedVersion,'Invalid staged ID; inspect before retrying');
 let after;
 try{
  for(let i=0;i<4;i++){
   try{after=await read(answer.id);break;}catch(e){if(e?.status!==404||i===3)throw e;await sleep(1200);}
  }
  const newEntry=inspect(after,answer.id);
  check(bytes(newEntry).equals(candidate),'Staged executable mismatch');
  check(stable(settings({...prev,bindings:[...prev.bindings,...approvedExtras]}))===stable(settings(after)),'Staged binding or metadata mismatch');
  const retained=p=>p.modules.filter(m=>m.name!==entry.name).map(m=>[m.name,m.content_type,sha(bytes(m))]).sort();
  check(stable(retained(prev))===stable(retained(after)),'Supplemental modules differ');
  check(await active()===previous&&await publicSettingsFingerprint()===conf,'Production changed while staging');
 }catch(e){throw Error('Inactive candidate '+answer.id+' not verified: '+e.message);}
 return {previousVersion:expectedVersion,stagedVersion:answer.id,sha256:sha(candidate),activeTrafficChanged:false,additionalBindings:approvedExtras.length,adminOnly};
}
