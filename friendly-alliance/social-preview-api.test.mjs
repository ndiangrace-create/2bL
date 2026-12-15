import test from 'node:test';
import assert from 'node:assert/strict';
import {previewFriendlySocialDraft} from './social-preview-api.mjs';
import {handleFriendlyOwner} from './store-owner-http.mjs';
const id='11111111-1111-4111-8111-111111111111',staffId='22222222-2222-4222-8222-222222222222';
const auth={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId};
const row={id,tenant_id:'tuibile',status:'active',public_consent:true,slug:'test-shop',review_revision:2,name:'測試店家',city:'臺中市',address:'地址',latitude:24,longitude:120,description:'PRIVATE',contacts:{phone:'PRIVATE'},offers:[{kind:'rental'}],photos:[{public_consent:true,object_path:'cover.webp',sort_order:0,public_url:'https://evil.invalid/private'}]};
const body={_tenantId:'tuibile',email:'owner@example.invalid',token:'a.b.c',storeId:id,revision:2};
const args={env:{},body,loadFreshAdminAuthorization:async()=>auth,dbRpc:async(e,n,p)=>{assert.equal(n,'friendly_social_source');assert.deepEqual(p,{p_store:id});return row;}};
test('reviewed public source yields only draft, with no invented photo or private data',async()=>{
 const r=await previewFriendlySocialDraft(args);assert.equal(r.status,200);assert.equal(r.requiresReview,true);assert.equal(r.draft.coverReady,false);assert.equal(r.draft.canonicalUrl,'https://2b-love.com/alliance/?shop=test-shop');assert.match(r.draft.body,/格位出租/);assert.doesNotMatch(JSON.stringify(r),/PRIVATE|evil.invalid|object_path/);
 const cover='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/photo/33333333-3333-4333-8333-333333333333';
 const withPhoto=await previewFriendlySocialDraft({...args,resolvePhoto:(path,store,tenant)=>{assert.equal(path,'cover.webp');assert.equal(store,id);assert.equal(tenant,'tuibile');return cover;}});
 assert.equal(withPhoto.draft.coverUrl,cover);
});
test('no stale or unauthorized preview even when revoked during read',async()=>{
 for(const change of [{revision:1},{storeId:'bad'},{_tenantId:'other'}])assert.notEqual((await previewFriendlySocialDraft({...args,body:{...body,...change}})).status,200);
 let reads=0;assert.equal((await previewFriendlySocialDraft({...args,dbRpc:async()=>++reads===1?row:{...row,status:'paused'}})).status,409);
 let checks=0;assert.equal((await previewFriendlySocialDraft({...args,loadFreshAdminAuthorization:async()=>++checks===1?auth:null})).status,403);
 assert.equal((await previewFriendlySocialDraft({...args,loadFreshAdminAuthorization:async()=>({...auth,scopeType:'session'}),dbRpc:async()=>assert.fail('unauthorized read')})).status,403);
});
test('real owner HTTP action only permits known origin and signed-session auth',async()=>{
 const req=(origin='https://2b-love.com')=>new Request('https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/admin?tenant=tuibile',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'previewFriendlySocialDraft',email:body.email,token:body.token,payload:{storeId:id,revision:2}})});
 const good=await handleFriendlyOwner({...args,request:req()});assert.equal(good.status,200);assert.match(good.headers.get('cache-control'),/no-store/);assert.equal((await good.json()).requiresReview,true);
 assert.equal((await handleFriendlyOwner({...args,request:req('https://evil.invalid')})).status,403);
});
