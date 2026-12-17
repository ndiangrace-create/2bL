import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stageInactive} from './stage-inactive-2bl.mjs';
const old='11111111-1111-4111-8111-111111111111',next='22222222-2222-4222-8222-222222222222',commit='b'.repeat(40),account='a'.repeat(32);
const root='/accounts/'+account+'/workers',p=root+'/workers/fixture-worker/versions';
const entry={name:'index.js',content_type:'application/javascript+module',content_base64:Buffer.from('original module').toString('base64')};
const before={id:old,main_module:entry.name,modules:[entry],compatibility_date:'2025-06-01',bindings:[{name:'SERVICE_KEY',type:'secret_text'},{name:'PUBLIC_URL',type:'plain_text',text:'fixture'}]};
const options={account,expectedVersion:old,expectedHash:createHash('sha256').update('original module').digest('hex'),candidate:Buffer.from('new module'),commit};
let writes=0,stage,mode,activeCalls;
function init(m='good'){writes=0;stage=undefined;mode=m;activeCalls=0;}
const get=async pth=>{
 if(pth.endsWith('/deployments'))return {deployments:[{id:'current-deployment',versions:[{version_id:(++activeCalls===2&&mode==='drift')?next:old,percentage:100}]}]};
 if(pth.endsWith('/workers/2bl-v7'))return {name:'2bl-v7',id:'fixture-worker',has_assets:mode==='has-assets'};
 if(pth===p+'/'+old+'?include=modules,sourcemaps')return mode==='foreign-binding'?{...before,bindings:[{name:'COSER_ENABLED',type:'plain_text',text:'yes'}]}:before;
 if(pth===p+'/'+next+'?include=modules,sourcemaps') return stage;
 if(pth.endsWith('/subdomain')||pth.endsWith('/schedules')||pth.endsWith('/settings'))return {};
 throw Error('unexpected GET '+pth);
};
const createVersion=async (pth,body)=>{
 assert.equal(pth,p);
 assert.equal(body.deploy,false);
 assert.deepEqual(body.bindings[0],{name:'SERVICE_KEY',type:'inherit',version_id:old});
 writes++;
 stage={...before,id:next,modules:mode==='replaced'?before.modules:body.modules,compatibility_date:mode==='changed-settings'?'2026-01-01':before.compatibility_date};
 return {id:next};
};
init();
const y=await stageInactive({...options,get,createVersion});
assert.equal(y.previousVersion,old);assert.equal(y.stagedVersion,next);assert.equal(y.activeTrafficChanged,false);assert.equal(writes,1);
for(const [m,msg,n] of [['drift',/active deployment changed/,0],['has-assets',/asset config differs/,0],['foreign-binding',/Unexpected binding name/,0],['replaced',/executable mismatch/,1],['changed-settings',/metadata mismatch/,1]]){
 init(m);await assert.rejects(stageInactive({...options,get,createVersion}),msg);assert.equal(writes,n);
}
init();await assert.rejects(stageInactive({...options,expectedHash:'c'.repeat(64),get,createVersion}),/baseline/);assert.equal(writes,0);
console.log('7 inactive-release safeguards passed with synthetic data; no network writes.');
