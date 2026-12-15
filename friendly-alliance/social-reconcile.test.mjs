import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {handleSocialReconcile} from './social-reconcile-http.mjs';
import {patchSocialReconciliation} from './patch-social-reconciliation.mjs';
const origin='https://2b-love.com', url='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/social-reconcile';
const p={tenant_id:'tuibile',id:'P1',campaign_id:'C1',revision:2,status:'failed',platforms:['facebook','instagram','threads'],scheduled_at:'2027-01-01T00:00:00Z'};
const a={tenant_id:'tuibile',post_id:'P1',platform:'facebook',status:'unknown',attempt_count:1,remote_id:'123_456',error_message:'SECRET_PROVIDER_TOKEN'};
const input={tenant:'tuibile',email:'owner@example.invalid',token:'synthetic',postId:'P1'};
test('owner reconciliation is read-only and distinguishes unknown, missing and published',async()=>{
 let calls=[],checks=0;
 const dbGet=async(_,table,q)=>{calls.push(table);assert.match(q,/tenant_id=eq.tuibile/);assert.doesNotMatch(q,/select=\*/);return table==='social_posts'?[p]:[a,{...a,platform:'instagram',status:'published',remote_id:'IG123'}]};
 const r=await handleSocialReconcile({request:new Request(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(input)}),env:{},dbGet,socialRequireOwner:async()=>{checks++;return true}});
 assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control'),/no-store/);
 const j=await r.json();assert.deepEqual(j.rows.map(x=>x.status),['unknown','published','not_recorded']);assert.equal(j.requiresManualCheck,true);assert.equal(j.rows[0].remoteId,'123_456');assert.doesNotMatch(JSON.stringify(j),/SECRET|error_message/);assert.equal(checks,2);assert.deepEqual(calls,['social_posts','social_publish_attempts','social_posts']);
});
test('rejects wrong origin, tenant, revoked owner, changed post and malformed attempts',async()=>{
 let calls=0,checks=0,mode='ok';
 const dbGet=async(_,table)=>{calls++;return table==='social_posts'?[mode==='changed'&&calls===3?{...p,revision:3}:p]:mode==='duplicate'?[a,a]:[a]};
 const invoke=(value=input,o=origin,auth=async()=>true)=>handleSocialReconcile({request:new Request(url,{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(value)}),env:{},dbGet,socialRequireOwner:auth});
 assert.equal((await invoke(input,'https://evil.invalid')).status,403);assert.equal((await invoke({...input,tenant:'other'})).status,400);assert.equal((await invoke(input,origin,async()=>false)).status,403);assert.equal(calls,0);
 assert.equal((await invoke(input,origin,async()=>++checks===1)).status,403);assert.equal(calls,3);
 calls=0;mode='changed';assert.equal((await invoke()).status,409);
 calls=0;mode='duplicate';assert.equal((await invoke()).status,503);
});
test('patch pinned existing social calendar without altering retry or scheduling logic',async()=>{
 const raw=await readFile(new URL('../reviewed-main/social.html',import.meta.url),'utf8');
 const out=patchSocialReconciliation(raw);
 assert.match(out,/data-social-reconcile=/);assert.match(out,/friendly-alliance\/social-reconcile/);
 for(const name of ['async function scheduleAll()','async function retryPost(id)','async function cancelPost(id)']){
  const line=raw.split('\n').find(x=>x.startsWith(name));assert.ok(line&&out.includes(line));
 }
 assert.throws(()=>patchSocialReconciliation(raw+'\n'),/reviewed main/);
});
