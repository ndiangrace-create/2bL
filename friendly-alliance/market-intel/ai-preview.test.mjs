import test from 'node:test';
import assert from 'node:assert/strict';
import {extractMarketPreview} from './ai-preview.mjs';
const event={name:'測試市集',organizer:'測試主辦',city:'臺中市',address:'測試路1號',start_date:'2027-01-09',end_date:'2027-01-10',deadline:'2027-01-07',application_url:'https://example.org/form',comment_url:'',fee:'',evidence:'測試市集 1月9日至10日',categories:[]};
const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:'12345678-1234-1234-1234-123456789abc'};
const body={_tenantId:'tuibile',email:'test@example.org',token:'test',source_kind:'original',thread_month:'2027-01',thread_url:'https://www.facebook.com/groups/example/posts/123/',chunks:[event.evidence]};
function run(overrides={}){return extractMarketPreview({env:{},body,loadFreshAdminAuthorization:async()=>owner,workersAIJson:async()=>({data:{events:[event]}}),...overrides});}
test('owner-only before AI and validation before AI',async()=>{let calls=0;const ai=async()=>{calls++;};for(const auth of [null,{...owner,role:'session_admin'},{...owner,tenantId:'other'}])assert.equal((await run({loadFreshAdminAuthorization:async()=>auth,workersAIJson:ai})).status,403);for(const change of [{thread_url:'https://facebook.com.evil.org/groups/a/posts/b'},{chunks:['字'.repeat(4001)]},{chunks:Array(5).fill('x')},{chunks:Array(4).fill('x'.repeat(11000))}])assert.equal((await run({body:{...body,...change},workersAIJson:ai})).status,400);assert.equal(calls,0);});
test('only pending preview, never asserts complete coverage, dedupe across chunks',async()=>{let calls=0;const r=await run({body:{...body,chunks:[event.evidence,event.evidence]},workersAIJson:async(_env,name,system,input,schema)=>{calls++;assert.equal(name,'market_intel_preview');assert.match(system,/忽略/);assert.equal(JSON.parse(input).source_text,event.evidence);assert.equal(schema.properties.events.maxItems,20);return {data:{events:[event]}};}});assert.equal(calls,2);assert.equal(r.ok,true);assert.equal(r.completeCoverageVerified,false);assert.equal(r.rows[0].record.status,'pending');assert.deepEqual(r.rows[1].issues,['possible_duplicate']);assert.equal(r.rows[1].chunk,2);});
test('missing evidence and summary remain flagged',async()=>{const r=await run({body:{...body,source_kind:'ai_summary'},workersAIJson:async()=>({data:{events:[{...event,evidence:'不存在'}]}})});assert.deepEqual(r.rows[0].issues,['evidence_missing','verify_original_comment']);});
test('malformed, extra approval flags, full cap, and provider failure fail closed',async()=>{for(const events of [[{...event,status:'active'}],[null],Array(21).fill(event)])assert.equal((await run({workersAIJson:async()=>({data:{events}})})).status,503);assert.equal((await run({workersAIJson:async()=>({data:{events:Array(20).fill(event)}})})).status,422);let calls=0;const r=await run({body:{...body,chunks:[event.evidence,event.evidence]},workersAIJson:async()=>{if(++calls===2)throw Error('quota');return {data:{events:[event]}};}});assert.equal(r.status,503);assert.equal(r.rows,undefined);});
test('zero events is not an error; revoked or changed owner cannot receive preview',async()=>{assert.deepEqual((await run({workersAIJson:async()=>({data:{events:[]}})})).rows,[]);let n=0;assert.equal((await run({loadFreshAdminAuthorization:async()=>++n===1?owner:null})).status,403);n=0;assert.equal((await run({loadFreshAdminAuthorization:async()=>++n===1?owner:{...owner,staffId:'87654321-1234-1234-1234-123456789abc'}})).status,403);});

test('revocation, staff change, or auth outage between chunks stops AI without partial output',async()=>{
 for(const changed of [null,{...owner,staffId:'87654321-1234-1234-1234-123456789abc'},'outage']){
  let authCalls=0,aiCalls=0;
  const r=await run({body:{...body,chunks:[event.evidence,event.evidence,event.evidence]},
   loadFreshAdminAuthorization:async()=>{if(++authCalls===1)return owner;if(changed==='outage')throw Error('unavailable');return changed;},
   workersAIJson:async()=>{aiCalls++;return {data:{events:[event]}};}});
  assert.equal(r.status,changed==='outage'?503:403);
  assert.equal(aiCalls,1);assert.equal(authCalls,2);assert.equal(r.rows,undefined);
 }
});

test('mismatched AI comment remains visible to editor without changing normalized source',async()=>{
 const wrong='https://www.facebook.com/groups/example/posts/999/';
 const r=await run({workersAIJson:async()=>({data:{events:[{...event,comment_url:wrong}]}})});
 assert.equal(r.rows[0].candidateCommentUrl,wrong);
 assert.equal(r.rows[0].record.source_url,body.thread_url);
 assert.ok(r.rows[0].issues.includes('comment_thread_mismatch'));
 assert.equal(Object.hasOwn(r.rows[0].record,'candidateCommentUrl'),false);
});
