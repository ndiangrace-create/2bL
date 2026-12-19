import {createHash} from 'node:crypto';
import {getVerifiedSource} from '../../scripts/read-active-2bl.mjs';
const e=process.env, account=e.CLOUDFLARE_ACCOUNT_ID,token=e.CLOUDFLARE_API_TOKEN;
const check=(b,m)=>{if(!b)throw Error(m)};
const current='f6a3d0ee-5632-4d30-91fd-7858e315b79c',priorHash='cf4abe2a54ae63d079ed9e6462e34be825155c5a33e16fa98708dd041a4ad927';
const newHash='b5630195082f470eb8e25702506a3d2aa0f49c32cc00f0edb6e89e18e326a8ad',next=e.HUANRI_APPROVED_WORKER_VERSION;
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const flags=['COSER_CONTEST_RELEASE_READY','COSER_PRICING_READY','COSER_SOLO_READY','COSER_CONTEST_PAYMENT_READY'];
const repo='ndiangrace-create/2bL', scope='SES_46f5567c897d42a181d6';
check(e.GITHUB_ACTIONS==='true'&&e.GITHUB_REPOSITORY===repo&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.HUANRI_APPROVED_SCOPE==='huanri-contest-only-fees-still-off'&&token&&/^[a-f\d]{32}$/.test(account??'')&&uuid.test(next??'')&&next!==current,'Protected release verification failed');
const root='/accounts/'+account+'/workers',route=root+'/scripts/2bl-v7/deployments';
const origin='https://api.cloudflare.com/client/v4';
async function request(path,payload){
 check(path.startsWith(root+'/'),'Invalid Worker route');
 check(!payload||path===route&&payload.versions?.length===1&&[next,current].includes(payload.versions[0].version_id)&&payload.versions[0].percentage===100,'Invalid production switch');
 const r=await fetch(origin+path,{method:payload?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
 check(r.ok,'Cloudflare returned HTTP '+r.status);
 const j=await r.json();check(j.success===true&&j.result,'Cloudflare did not confirm response');return j.result;
}
await getVerifiedSource({get:request,account,expectedVersion:current,expectedDigest:priorHash});
const w=await request(root+'/workers/2bl-v7');
check(w.name==='2bl-v7'&&w.has_assets!==true&&/^[a-zA-Z0-9_-]{1,90}$/.test(w.id??''),'Unexpected Worker identity');
const read=id=>request(root+'/workers/'+w.id+'/versions/'+id+'?include=modules,sourcemaps');
const [a,b]=await Promise.all([read(current),read(next)]);
const hash=x=>createHash('sha256').update(x).digest('hex');
const order=x=>Array.isArray(x)?x.map(order):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,order(x[k])])):x;
const stable=x=>JSON.stringify(order(x));
const modules=x=>x.modules?.map(m=>[m.name,m.content_type,hash(Buffer.from(m.content_base64,'base64'))]).sort((u,v)=>u[0].localeCompare(v[0]));
const bindings=x=>x.bindings?.map(m=>['secret_text','secret_key'].includes(m.type)?{name:m.name,type:m.type}:m).sort((u,v)=>u.name.localeCompare(v.name));
check(a.id===current&&b.id===next&&a.bindings?.length>0&&b.bindings?.length===a.bindings.length+flags.length&&new Set(b.bindings.map(x=>x.name)).size===b.bindings.length,'Version or binding inventory changed');
const reserved=b.bindings.filter(x=>flags.includes(x.name));
check(reserved.length===flags.length&&reserved.every(x=>x.type==='plain_text'&&x.text==='true'),'Activation controls differ');
check(stable(bindings(a))===stable(bindings({...b,bindings:b.bindings.filter(x=>!flags.includes(x.name))})),'Unexpected changes to existing settings');
for(const field of ['cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model','assets','migrations','migration_tag'])
 check(stable(a[field])===stable(b[field]),'Production setting differs: '+field);
const oldM=modules(a),newM=modules(b);
check(oldM?.length===1&&newM?.length===1&&oldM[0][0]===a.main_module&&newM[0][0]===b.main_module&&oldM[0][1]===newM[0][1]&&oldM[0][2]===priorHash&&newM[0][2]===newHash,'Candidate executable is not the verified exact build');
const live='https://2bl-v7.ndiangrace.workers.dev/';
async function publicView(){
 const r=await fetch(live+'?action=coserSettings&tenant=tuibile&sessionId='+scope+'&_qa='+Date.now(),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)});
 check(r.ok,'Public experience settings unavailable');
 const x=await r.json();
 check(x?.readiness?.enabled===true&&x?.readiness?.receive===true,'Existing registration is not open');
 check(x.competitionPricing?.active!==true&&x.solo?.open!==true,'Unexpected early price activation');
 const view=['debut','talent','duo','photographer'].map(k=>[k,x[k]?.open,x[k]?.limit??null,x[k]?.version??null,x[k]?.displayName??null]);
 check(view.every(v=>typeof v[1]==='boolean'),'Existing options missing from public form');
 return stable(view);
}
const oldView=await publicView();
const readTraffic=async()=>(await request(route)).deployments?.[0];
// Reuse the audited rollout structure; its old release pin is intentionally not reused.
// Lift only its phase/verification semantics into this exact current copy.
const traffic=async()=>{const x=await readTraffic();check(uuid.test(x?.id??'')&&x?.versions?.length===1&&x.versions[0].percentage  == 100,'Ambiguous production rollout');return {id:x.id,version:x.versions[0].version_id}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const initial=await traffic();check(initial.version===current,'Original production changed after preflight');
const send=version=>request(route,{strategy:'percentage',versions:[{version_id:version,percentage:100}],annotations:{'workers/message':version===next?'2BL Huanri contest backend (prices off)':'2BL Huanri contest restore previous backend'}});
const out=await send(next);
check(uuid.test(out?.id??''),'Switch result uncertain; compare traffic before retry');
let seen=false;
for(let i=0;i<6;i++){const n=await traffic();if(n.id===out.id&&n.version===next){seen=true;break}check(stable(n)===stable(initial),'Another production deployment is present');await wait(1500)}
check(seen,'New backend cannot be confirmed; investigate without repeating the switch');
let smoke=false;
for(let i=0;i<4;i++){try{if(await publicView()===oldView){smoke=true;break}}catch{}await wait(1700)}
if(!smoke){
 const n=await traffic();check(n.id===out.id&&n.version===next,'Another production deployment landed; do not roll back automatically');
 const undo=await send(current);check(uuid.test(undo?.id??''),'Rollback requested but not confirmed');
 for(let i=0;i<6;i++){const now=await traffic();if(now.id===undo.id&&now.version===current){check(await publicView()===oldView,'Original public form is not back yet');throw Error('Candidate public health check failed; previous Worker restored and public form verified');}
  check(now.id===out.id&&now.version===next,'Rollback uncertain; deployment changed');await wait(1500)}
 throw Error('Rollback not visible yet; inspect traffic');
}
const final=await traffic();
check(final.id===out.id&&final.version===next,'Traffic changed after verification');
console.log(JSON.stringify({backendVerified:next,activeTrafficPercent:100,rollbackVersion:current,preservedOriginalOptions:4,feesEnabled:false}));
