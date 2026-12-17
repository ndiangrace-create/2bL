import assert from 'node:assert/strict';
import {build,check,CURRENT} from './core.mjs';
const {GITHUB_REPOSITORY,GITHUB_REF,GITHUB_EVENT_NAME,GITHUB_ACTIONS,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,COSER_PROTECTION_MODE}=process.env;
assert.ok(GITHUB_REPOSITORY==='ndiangrace-create/2bL'&&GITHUB_REF==='refs/heads/main'&&GITHUB_EVENT_NAME==='workflow_dispatch'&&GITHUB_ACTIONS==='true'&&COSER_PROTECTION_MODE==='stage-closed-protection'&&token&&/^[a-f0-9]{32}$/.test(account??''),'Protected workflow only');
const root='/accounts/'+account+'/workers';
const answer=async (path,method='GET',body)=>{
 assert.ok(path.startsWith(root+'/')&&(method==='GET'||method==='POST'&&path===root+'/workers/'+workerId+'/versions'&&body?.deploy===false),'No unsupported writes');
 const res=await fetch('https://api.cloudflare.com/client/v4'+path,{method,redirect:'error',signal:AbortSignal.timeout(28000),headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 if(!res.ok){const e=Error(method+' provider HTTP '+res.status);e.http=res.status;throw e;}
 const v=await res.json();assert.ok(v.success===true&&v.result,'Provider could not verify action');return v.result;
};
const traffic=async()=>{const d=(await answer(root+'/scripts/2bl-v7/deployments')).deployments?.[0];assert.ok(d?.id&&d.versions?.length===1&&d.versions[0].version_id===CURRENT&&Number(d.versions[0].percentage)===100,'Expected live version has moved');return d.id;};
const before=await traffic();
const service=await answer(root+'/workers/2bl-v7');assert.ok(service.name==='2bl-v7'&&/^[A-Za-z0-9_-]{1,90}$/.test(service.id??''),'Wrong Worker');const workerId=service.id;
const path=root+'/workers/'+workerId+'/versions';const read=id=>answer(path+'/'+id+'?include=modules');
const old=await read(CURRENT);
const {body,expectedBindings}=build(old,'2027-09-30T15:59:59.000Z');
assert.equal(await traffic(),before,'Changed production version before staging');
const created=await answer(path,'POST',body);
assert.ok(/^[a-f0-9-]{36}$/.test(created.id??'')&&created.id!==CURRENT,'Uncertain stage result; inspect without repeating');
let loaded;
for(let attempt=0;attempt<5;attempt++){
 try{loaded=await read(created.id);break;}catch(e){if(e.http!==404||attempt===4)throw e;await new Promise(r=>setTimeout(r,1400));}
}
assert.equal(loaded.id,created.id,'Wrong new inactive version');
check(old,loaded,expectedBindings);
assert.equal(await traffic(),before,'Live traffic changed during staging');
console.log(JSON.stringify({stagedVersion:created.id,previousVersion:CURRENT,closed:true,sameExecutable:true,activeTrafficChanged:false,publicGateUnchanged:true,noAutomaticDeletion:true}));
