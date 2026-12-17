import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { guardedPromotion,checkCandidate } from './activate-coser-admin.mjs';
const old='76c2d8cb-591b-4a4e-b11d-d6888da01410', next='0303a796-7b0b-432f-a743-741f0b355e54';
const sha=createHash('sha256').update('new').digest('hex');
const mod=x=>({name:'index.js',content_type:'application/javascript+module',content_base64:Buffer.from(x).toString('base64')});
const before={id:old,main_module:'index.js',compatibility_date:'2025-01-01',modules:[mod('old')],bindings:[{name:'ORIGINAL',type:'secret_text'}]};
const after={...before,id:next,modules:[mod('new')],bindings:[...before.bindings,
 {name:'COSER_NATIVE_MODE',type:'plain_text',text:'configured'},{name:'COSER_APPROVED_SESSION',type:'plain_text',text:'SES_46f5567c897d42a181d6'}]};
checkCandidate(before,after,{next,sha});
assert.throws(()=>checkCandidate(before,{...after,bindings:[...after.bindings,{name:'COSER_PROFILE_KEY_ID',type:'plain_text',text:'unexpected'}]},{next,sha}),/bindings/);
assert.throws(()=>checkCandidate(before,{...after,compatibility_date:'2026-11-01'},{next,sha}),/settings/);
assert.throws(()=>checkCandidate(before,{...after,modules:[mod('modified')]},{next,sha}),/digest/);
let writes,current,mode,callCount;
const u1='11111111-1111-4111-8111-111111111111',u2='22222222-2222-4222-8222-222222222222',u3='33333333-3333-4333-8333-333333333333';
const mk=(id,version_id)=>({id,versions:[{version_id,percentage:100}]});
function reset(m){mode=m;current=mk(u1,old);writes=[];callCount=0;}
const readTraffic=async()=>{
 if(++callCount===2&&mode==='before-drift')current=mk(u3,next);
 return current;
};
const sendTraffic=async version=>{
 writes.push(version);
 if(mode==='uncertain')throw Error('failed');
 current=mk(version===next?u2:u3,version);
 return {id:current.id};
};
const smoke=async phase=>{
 if(phase==='after'&&['smoke-fail','after-drift'].includes(mode)){
  if(mode==='after-drift')current=mk(u3,old);
  throw Error('health check failure');
 }
};
const run=()=>guardedPromotion({next,readTraffic,sendTraffic,smoke,pauseFor:async()=>{}});
reset('ok');assert.deepEqual(await run(),{rollbackVersion:old,activeVersion:next,deploymentId:u2,publicIntake:false});assert.deepEqual(writes,[next]);
reset('before-drift');await assert.rejects(run(),/stopped/);assert.deepEqual(writes,[]);
reset('uncertain');await assert.rejects(run(),/uncertain/);assert.deepEqual(writes,[next]);
reset('smoke-fail');await assert.rejects(run(),/restored and ping verified/);assert.deepEqual(writes,[next,old]);
reset('after-drift');await assert.rejects(run(),/do not auto-rollback/);assert.deepEqual(writes,[next]);
console.log('9 protected admin-only activation invariants passed without network access.');
