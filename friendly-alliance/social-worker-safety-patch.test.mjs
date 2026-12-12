import test from 'node:test';
import assert from 'node:assert/strict';
import {blobSha,patchVerifiedWorker,retryReplacement} from './social-worker-safety-patch.mjs';
function harness({attempts=[],status='failed',platforms=['facebook','instagram'],readFails=false,updated=[{}]}={}){
  const writes=[]; const fn=new Function('socialOwnedPost','dbGet','dbUpdateReturning','socialStringArray','SOCIAL_TENANT_ID','nowIso','jsonErr','jsonOk',retryReplacement+';return hSocialRetryPost;')(
    async()=>({id:'post_1',status,platforms}),async()=>{if(readFails)throw Error('db');return attempts;},async(...a)=>{writes.push(a);return updated;},a=>a,'tuibile',()=> '2026-12-13T00:00:00Z',error=>({error}),x=>x);
  return {writes,run:()=>fn({}, {postId:'post_1'})};
}
test('unattempted post can retry without deleting attempts',async()=>{const h=harness();assert.deepEqual(await h.run(),{ok:true});assert.equal(h.writes.length,1);assert.match(h.writes[0][2],/status=eq.failed/);});
for(const status of ['unknown','processing','failed'])test('blocks historical '+status,async()=>{const h=harness({attempts:[{status,platform:'facebook'}]});assert.ok((await h.run()).error);assert.equal(h.writes.length,0);});
test('partial success retains published attempt; retry only remaining platforms',async()=>{const h=harness({attempts:[{status:'published',platform:'facebook',remote_id:'1'}]});assert.deepEqual(await h.run(),{ok:true});assert.equal(h.writes.length,1);});
test('all published blocked',async()=>{const h=harness({platforms:['facebook'],attempts:[{status:'published',platform:'facebook',remote_id:'1'}]});assert.ok((await h.run()).error);assert.equal(h.writes.length,0);});
test('db read fails closed',async()=>{const h=harness({readFails:true});assert.ok((await h.run()).error);assert.equal(h.writes.length,0);});
test('compare and set lost race',async()=>{const h=harness({updated:[]});assert.ok((await h.run()).error);});
test('reject unverified worker blob',()=>{assert.throws(()=>patchVerifiedWorker('changed'),/baseline mismatch/);assert.equal(blobSha('hello\n'),'ce013625030ba8dba906f756967f9e9ca394464a');});
