import test from 'node:test';
import assert from 'node:assert/strict';
import {auditActiveWorker,auditInvocationAllowed} from './protected-live-audit.mjs';
const V='f6a3d0ee-299f-4de1-8f0d-287d91b57339',account='1'.repeat(32);
const source='function hConfirmPayment(){} const native = "coser_wire_team_once_submit"; const privateExample = "DO_NOT_PRINT";';
const obj={main_module:'worker.js',id:V,modules:[{name:'worker.js',content_type:'application/javascript+module',content_base64:Buffer.from(source).toString('base64')}]};
function fixture({drift=false,mismatch=false}={}){
 let calls=0;
 return async url=>{
  if(url.endsWith('/deployments')){
   calls++;return {deployments:[{id:drift&&calls>1?'new':'before',versions:[{version_id:V,percentage:100}]}]};
  }
  if(url.endsWith('/workers/2bl-v7'))return {id:'2bl-v7',name:'2bl-v7'};
  if(url.includes('/versions/'))return mismatch?{...obj,id:'wrong'}:obj;
  throw Error('no other routes');
 };
}
test('report only digest, known route marker counts, actual version and no source',async()=>{
 const out=await auditActiveWorker({get:fixture(),account,expectedPrefix:'f6a3d0ee'});
 assert.equal(out.version,V);assert.equal(out.writes,0);
 assert.equal(out.markers['function hConfirmPayment('],1);
 assert.doesNotMatch(JSON.stringify(out),/DO_NOT_PRINT|privateExample|base64/);
});
test('mismatched, changed or nonprotected versions cannot pass',async()=>{
 for(const cfg of [{drift:true},{mismatch:true}])await assert.rejects(auditActiveWorker({get:fixture(cfg),account,expectedPrefix:'f6a3d0ee'}));
 await assert.rejects(auditActiveWorker({get:fixture(),account,expectedPrefix:'f6a3d0ef'}));
 assert.equal(auditInvocationAllowed({GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'ndiangrace-create/2bL',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'push'}),false);
 assert.equal(auditInvocationAllowed({GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'ndiangrace-create/2bL',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch'}),true);
});
