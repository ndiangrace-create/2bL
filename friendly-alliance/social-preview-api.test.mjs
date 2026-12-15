import test from 'node:test';
import assert from 'node:assert/strict';
import {previewFriendlySocialDraft,saveFriendlySocialDraft} from './social-preview-api.mjs';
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

test('explicit save uses server-regenerated preview, platform scope and deterministic draft IDs',async()=>{
 const platform={...auth,role:'platform_super_admin',scopeType:'platform',capabilities:{canPlatform:true}};
 const preview=await previewFriendlySocialDraft(args);
 assert.match(preview.previewFingerprint,/^[a-f0-9]{64}$/);
 const campaignId='FAS_'+id.replace(/-/g,'')+'_2',postId=campaignId+'_1';
 const writes=[];let outcome='created';
 const input={...body,previewFingerprint:preview.previewFingerprint};
 const saveArgs={...args,body:input,loadFreshAdminAuthorization:async()=>platform,dbRpc:async(e,n,p)=>{
  if(n==='friendly_social_source')return row;
  assert.equal(n,'friendly_create_social_draft');writes.push(p);
  return {outcome,campaignId,postId,postStatus:'draft'};
 }};
 const first=await saveFriendlySocialDraft(saveArgs);
 assert.equal(first.status,200);assert.equal(first.outcome,'created');assert.equal(first.postId,postId);
 assert.deepEqual(writes[0],{p_store:id,p_revision:2,p_public:row,p_title:preview.draft.title,p_body:preview.draft.body,p_cover:null,p_actor:staffId,p_actor_email:body.email});
 outcome='existing';assert.equal((await saveFriendlySocialDraft(saveArgs)).outcome,'existing');
 assert.deepEqual(writes[0],writes[1]);
 assert.equal((await saveFriendlySocialDraft({...saveArgs,loadFreshAdminAuthorization:async()=>auth})).status,403);
 for(const change of [{p_body:'client text'},{previewFingerprint:'0'.repeat(64)},{revision:1},{storeId:'bad'}]){
  assert.notEqual((await saveFriendlySocialDraft({...saveArgs,body:{...input,...change}})).status,200);
 }
 let checks=0;
 assert.equal((await saveFriendlySocialDraft({...saveArgs,loadFreshAdminAuthorization:async()=>++checks===1?platform:null})).status,403);
 assert.equal(writes.length,2);
 outcome='stale';assert.equal((await saveFriendlySocialDraft(saveArgs)).status,409);
 outcome='conflict';assert.equal((await saveFriendlySocialDraft(saveArgs)).status,409);
 assert.doesNotMatch(JSON.stringify(first),/PRIVATE|object_path|evil.invalid/);
});
test('save action is wired to actual owner HTTP handler, rejects tenant-only owners',async()=>{
 const platform={...auth,role:'platform_super_admin',scopeType:'platform',capabilities:{canPlatform:true}};
 const preview=await previewFriendlySocialDraft(args);
 const req=()=>new Request('https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/admin?tenant=tuibile',{method:'POST',headers:{Origin:'https://2b-love.com','Content-Type':'application/json'},body:JSON.stringify({action:'saveFriendlySocialDraft',email:body.email,token:body.token,payload:{storeId:id,revision:2,previewFingerprint:preview.previewFingerprint}})});
 const campaignId='FAS_'+id.replace(/-/g,'')+'_2',postId=campaignId+'_1';
 const res=await handleFriendlyOwner({...args,request:req(),loadFreshAdminAuthorization:async()=>platform,dbRpc:async(e,n,p)=>n==='friendly_social_source'?row:{outcome:'created',campaignId,postId,postStatus:'draft'}});
 assert.equal(res.status,200);assert.equal((await res.json()).postId,postId);assert.match(res.headers.get('cache-control'),/no-store/);
 assert.equal((await handleFriendlyOwner({...args,request:req()})).status,403);
});
