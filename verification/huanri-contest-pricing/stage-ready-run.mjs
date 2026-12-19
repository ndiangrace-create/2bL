import {createHash} from 'node:crypto';
import {stageReadyInactive} from './stage-ready-worker.mjs';
import {getVerifiedSource} from '../../scripts/read-active-2bl.mjs';
const e=process.env, account=e.CLOUDFLARE_ACCOUNT_ID,token=e.CLOUDFLARE_API_TOKEN;
const check=(x,m)=>{if(!x)throw Error(m)};
const expectedVersion='f6a3d0ee-5632-4d30-91fd-7858e315b79c',expectedHash='cf4abe2a54ae63d079ed9e6462e34be825155c5a33e16fa98708dd041a4ad927';
const pinnedInactive='ce676567-f039-49e5-a6b5-1c7b010a6532',candidateHash='b5630195082f470eb8e25702506a3d2aa0f49c32cc00f0edb6e89e18e326a8ad';
check(e.GITHUB_ACTIONS==='true'&&e.GITHUB_REPOSITORY==='ndiangrace-create/2bL'&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.STAGE_ONLY==='verified-inactive-only'&&token&&/^[a-f0-9]{32}$/.test(account??''),'Protected staging gate not met');
const root='/accounts/'+account+'/workers',origin='https://api.cloudflare.com/client/v4';
async function request(route,data){
 check(route.startsWith(root+'/'),'Unexpected outside Worker route');
 check(!data||/^\/workers\/[A-Za-z0-9_-]+\/versions$/.test(route.slice(root.length))&&data.deploy===false,'No traffic switch allowed');
 const r=await fetch(origin+route,{method:data?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 if(!r.ok){const error=Error('Cloudflare returned HTTP '+r.status);error.status=r.status;throw error;}
 const j=await r.json();check(j.success===true&&j.result,'Unverified provider response');return j.result;
}
const get=r=>request(r);
await getVerifiedSource({get,account,expectedVersion,expectedDigest:expectedHash});
const w=await get(root+'/workers/2bl-v7');
check(w.name==='2bl-v7'&&/^[A-Za-z0-9_-]{1,90}$/.test(w.id??''),'Wrong Worker');
const source=await get(root+'/workers/'+w.id+'/versions/'+pinnedInactive+'?include=modules');
const m=source.modules?.filter(x=>x.name===source.main_module);
check(source.id===pinnedInactive&&m.length===1&&m[0].content_type==='application/javascript+module','Inactive candidate differs');
const bytes=Buffer.from(m[0].content_base64,'base64');
check(createHash('sha256').update(bytes).digest('hex')===candidateHash,'Inactive executable changed');
const answer=await stageReadyInactive({get,createVersion:(r,p)=>request(r,p),account,expectedVersion,expectedHash,candidate:bytes,commit:e.GITHUB_SHA});
check(answer.sha256===candidateHash&&answer.additionalBindings===4&&answer.activeTrafficChanged===false,'Candidate staging evidence differs');
console.log(JSON.stringify(answer));
