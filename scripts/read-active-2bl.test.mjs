import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { getVerifiedSource } from './read-active-2bl.mjs';
const account='a'.repeat(32);
const expectedVersion='11111111-1111-4111-8111-111111111111';
const source=Buffer.from('export default {fetch(){}};\n');
const expectedDigest=createHash('sha256').update(source).digest('hex');
const versionPath='/accounts/'+account+'/workers/workers/worker-id/versions/'+expectedVersion+'?include=modules';
let deployCalls, requests, edit;
const baseVersion={id:expectedVersion,main_module:'main.mjs',modules:[{name:'main.mjs',content_type:'application/javascript+module',content_base64:source.toString('base64')}]};
const reset=()=>{deployCalls=0;requests=[];edit={};};
const get=async route=>{
  requests.push(route);
  if(route.endsWith('/deployments')){
    deployCalls++;
    return {deployments:[{id:deployCalls===2&&edit.race?'second':'first',versions:[{percentage:edit.share??100,version_id:edit.active??expectedVersion}]}]};
  }
  if(route.endsWith('/workers/2bl-v7')) return {name:edit.name??'2bl-v7',id:'worker-id'};
  assert.equal(route,versionPath);
  return {...baseVersion,...edit.config};
};
const run=()=>getVerifiedSource({get,account,expectedVersion,expectedDigest});
reset();
const verified=await run();
assert.deepEqual(verified.bytes,source);
assert.equal(verified.publicReport.sha256,expectedDigest);
assert.equal(requests.length,4);
for(const [attrs, msg, count] of [
 [{share:75},/No single active/,1],
 [{active:'22222222-2222-4222-8222-222222222222'},/Active version changed/,1],
 [{name:'wrong'},/Wrong Worker/,2],
 [{config:{modules:[]}},/Invalid entry module/,3],
 [{config:{modules:[{...baseVersion.modules[0],content_base64:'!!'}]}},/Invalid module encoding/,3],
 [{config:{modules:[{...baseVersion.modules[0],content_base64:Buffer.from('different').toString('base64')}]}},/digest mismatch/,3],
 [{race:true},/changed while reading/,4]
]){
 reset();edit=attrs;
 await assert.rejects(run,msg);
 assert.equal(requests.length,count);
}
console.log('Protected source preflight: 8 scenarios passed with synthetic GET data; no network or production writes.');
