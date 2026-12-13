import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkerPublish} from './social-worker-adapter.mjs';
const post={id:'POST_1',campaign_id:'CAM_1',tenant_id:'tuibile',status:'publishing',scheduled_at:'2026-12-13T01:00:00Z',facebook_text:'核准文案',image_url:'https://example.com/cover.jpg',platforms:['facebook'],destinations:{facebookPageId:'page'},hashtags:[],facebook_partner_ids:[],instagram_partner_ids:[],mention_status:{}};
function fixture(){
 const calls=[],updates=[];
 const f={env:{},post,connection:{selected_page_id:'page'},platform:'facebook',token:'test',dbGet:async(_,table)=>table==='social_posts'?[post]:[],dbRpc:async(_,name,args)=>{calls.push([name,args]);return true;},dbUpdateReturning:async(_,table,query,data)=>{updates.push({table,query,data});return [data];},beginAttempt:async()=>({id:'PUB_1',tenant_id:'tuibile',post_id:post.id,platform:'facebook',status:'processing',attempt_count:1}),boundary:async x=>await x.reserve({tenant_id:x.post.tenant_id,platform:x.platform,attempt_id:x.attempt.id,attempt_count:x.attempt.attempt_count,post_id:x.post.id})?x.publish():{ok:false,error:'額度已滿'},loadBinding:async()=>({kind:'legacy'}),resolvePhoto:()=>null,adapters:{facebook:async()=>{calls.push(['remote']);return {remoteId:'remote1'};}},clock:()=>new Date('2026-12-13T00:00:00+08:00')};
 return {f,calls,updates};
}
test('RPC before remote, CAS confirmation',async()=>{const {f,calls,updates}=fixture();assert.equal((await runWorkerPublish(f)).remoteId,'remote1');assert.deepEqual(calls.map(x=>x[0]),['authorize_social_publish','remote']);assert.equal(calls[0][1].p_count,1);assert.equal(calls[0][1].p_campaign,'CAM_1');assert.equal(calls[0][1].p_target,'page');assert.equal(calls[0][1].p_payload.texts.facebook,'核准文案');assert.match(updates[0].query,/status=eq.processing&attempt_count=eq.1/);assert.equal(updates[0].data.status,'published');});
test('quota rejects non-boolean RPC response',async()=>{const {f,calls,updates}=fixture();f.dbRpc=async()=>[true];assert.equal((await runWorkerPublish(f)).ok,false);assert.equal(calls.length,0);assert.equal(updates[0].data.status,'failed');});
test('withdrawn post does not claim',async()=>{const {f,calls,updates}=fixture();f.dbGet=async()=>[];f.beginAttempt=async()=>assert.fail();assert.equal((await runWorkerPublish(f)).ok,false);assert.equal(calls.length+updates.length,0);});
test('fresh rows used rather than stale claim',async()=>{const {f}=fixture();f.dbGet=async()=>[{...post,destinations:'{"facebookPageId":"new"}'}];f.boundary=async x=>{assert.equal(x.post.destinations.facebookPageId,'new');return {ok:false,error:'已變更'};};assert.equal((await runWorkerPublish(f)).ok,false);});
test('previously published skips without quota',async()=>{const {f,calls}=fixture();f.beginAttempt=async()=>null;f.dbGet=async(_,table)=>table==='social_posts'?[post]:[{status:'published',remote_id:'old'}];assert.equal((await runWorkerPublish(f)).skipped,true);assert.equal(calls.length,0);});
test('provider timeout unknown, redacts provider details',async()=>{const {f,updates}=fixture();f.adapters.facebook=async()=>{throw Error('secret token');};const result=await runWorkerPublish(f);assert.equal(result.ok,false);assert.equal(updates[0].data.status,'unknown');assert.doesNotMatch(JSON.stringify([result,updates]),/secret token/);});
test('confirmation CAS failure never retries remote',async()=>{const {f,calls,updates}=fixture();f.dbUpdateReturning=async(...args)=>{updates.push(args[3]);return [];};assert.equal((await runWorkerPublish(f)).ok,false);assert.equal(calls.filter(x=>x[0]==='remote').length,1);assert.equal(updates[1].status,'unknown');assert.equal(updates[1].remote_id,'remote1');});
test('malformed DB payload blocks remote',async()=>{const {f,calls}=fixture();f.dbGet=async()=>[{...post,destinations:'{'}];assert.equal((await runWorkerPublish(f)).ok,false);assert.equal(calls.length,0);});
test('quota RPC error blocks remote',async()=>{const {f,calls,updates}=fixture();f.dbRpc=async()=>{throw Error('database unavailable');};assert.equal((await runWorkerPublish(f)).ok,false);assert.equal(calls.length,0);assert.equal(updates[0].data.status,'failed');});

test('post changed or withdrawn during quota wait blocks remote, records preflight failure',async()=>{
 for(const mode of ['withdrawn','edited','db_error']){
  const {f,calls,updates}=fixture();let reads=0;
  f.dbGet=async()=>{if(++reads===1)return [post];if(mode==='db_error')throw Error('DB');return mode==='withdrawn'?[]:[{...post,facebook_text:'changed'}]};
  assert.equal((await runWorkerPublish(f)).ok,false);
  assert.deepEqual(calls.map(x=>x[0]),['authorize_social_publish']);assert.equal(updates[0].data.status,'failed');
 }
});
test('reordered JSON object keys from DB do not falsely invalidate claimed post',async()=>{
 const {f,calls}=fixture();let reads=0;f.dbGet=async()=>[++reads===1?post:Object.fromEntries(Object.entries(post).reverse())];
 assert.equal((await runWorkerPublish(f)).ok,true);assert.deepEqual(calls.map(x=>x[0]),['authorize_social_publish','remote']);
});
