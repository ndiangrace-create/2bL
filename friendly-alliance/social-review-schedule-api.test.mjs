import test from 'node:test';
import assert from 'node:assert/strict';
import {previewFriendlySocialSchedule,scheduleFriendlySocialDraft,readFriendlySocialScheduleOptions} from './social-review-schedule-api.mjs';
import {handleFriendlyOwner} from './store-owner-http.mjs';
import {allianceSource,verifyApproval} from './social-review-gate.mjs';

const id='11111111-1111-4111-8111-111111111111',staffId='22222222-2222-4222-8222-222222222222';
const cid='FAS_'+id.replace(/-/g,'')+'_2',pid=cid+'_1';
const auth={tenantId:'tuibile',role:'platform_super_admin',scopeType:'platform',allowedSessionIds:null,staffId,capabilities:{canPlatform:true}};
const row={id,tenant_id:'tuibile',status:'active',public_consent:true,slug:'shop',review_revision:2,name:'測試店家',city:'臺中市',address:'地址',latitude:24,longitude:120,contacts:{phone:'PRIVATE'},offers:[{kind:'rental'}],photos:[{public_consent:true,object_path:'cover.webp',sort_order:0}]};
const cover='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/photo/33333333-3333-4333-8333-333333333333';
const resolvePhoto=()=>cover,source=allianceSource(row,'https://2b-love.com/alliance/?shop=shop',resolvePhoto);
const campaign={id:cid,tenant_id:'tuibile',friendly_store_id:id,archived_at:null,source_snapshot:{store_revision:2}};
const post={id:pid,tenant_id:'tuibile',campaign_id:cid,status:'draft',revision:1,facebook_text:source.body,instagram_text:source.body,threads_text:source.body,image_url:cover,image_storage_path:null};
const conn={id:'connection',tenant_id:'tuibile',status:'connected',available_accounts:[{pageId:'123',pageName:'測試粉專',encryptedPageToken:'PRIVATE_TOKEN',instagramAccounts:[{id:'456',username:'ig'}]}],threads_status:'connected',selected_threads_id:'789',selected_threads_username:'threads',encrypted_threads_token:'PRIVATE_THREADS'};
const body={_tenantId:'tuibile',email:'owner@example.invalid',token:'a.b.c',campaignId:cid,postRevision:1,storeRevision:2,platforms:['facebook','instagram','threads'],destinations:{facebookPageId:'123',instagramId:'456',threadsId:'789'},scheduledAt:'2099-01-01T12:00:00.000Z',hashtags:['#友善店家']};
const fixture=()=>{
 const writes=[],reads=[];
 const args={env:{},body,resolvePhoto,loadFreshAdminAuthorization:async()=>auth,dbGet:async(e,t,q)=>{reads.push(t);assert.match(q,/tenant_id=eq.tuibile/);return [({social_campaigns:campaign,social_posts:post,social_meta_connections:conn})[t]];},dbRpc:async(e,n,p)=>{if(n==='friendly_social_source')return row;assert.equal(n,'friendly_schedule_reviewed_post');writes.push(p);return {ok:true,revision:2};}};
 return {args,writes,reads};
};
test('review is read-only, confirm binds exact source, targets and schedule to existing transaction',async()=>{
 const {args,writes}=fixture();
 const preview=await previewFriendlySocialSchedule(args);assert.equal(preview.status,200,JSON.stringify(preview));assert.equal(writes.length,0);
 assert.doesNotMatch(JSON.stringify(preview),/PRIVATE|object_path/);
 assert.deepEqual(preview.review.destinations,body.destinations);
 assert.equal(preview.review.coverUrl,cover);
 const confirmed=await scheduleFriendlySocialDraft({...args,body:{...body,previewFingerprint:preview.previewFingerprint}});
 assert.equal(confirmed.status,200,JSON.stringify(confirmed));assert.equal(confirmed.postStatus,'scheduled');
 assert.equal(writes.length,1);const w=writes[0];assert.equal(w.p_campaign,cid);assert.equal(w.p_expected_revision,1);assert.equal(w.p_store_revision,2);
 assert.equal(w.p_item.facebookText,source.body);assert.equal(w.p_item.imageUrl,cover);assert.equal(w.p_approval.reviewer_id,staffId);
 const payload={id:pid,tenant_id:'tuibile',campaign_id:cid,facebook_text:source.body,instagram_text:source.body,threads_text:source.body,hashtags:body.hashtags,facebook_partner_ids:[],instagram_partner_ids:[],scheduled_at:body.scheduledAt,platforms:body.platforms,destinations:body.destinations,image_url:cover,image_storage_path:''};
 assert.ok(await verifyApproval(w.p_approval,source,payload,'threads'));
});
test('reject forged/stale requests, edited draft, revoked cover and authorization, duplicate target',async()=>{
 const {args,writes}=fixture();
 const prev=await previewFriendlySocialSchedule(args);const input={...body,previewFingerprint:prev.previewFingerprint};
 for(const change of [{hashtags:['#不同']},{scheduledAt:'2099-01-02T12:00:00.000Z'},{postRevision:2},{storeRevision:1},{platforms:['facebook'],destinations:{facebookPageId:'999'}},{imageUrl:'https://evil.invalid/'},{previewFingerprint:'0'.repeat(64)}]){
  assert.notEqual((await scheduleFriendlySocialDraft({...args,body:{...input,...change}})).status,200);
 }
 for(const replacement of [{social_posts:{...post,facebook_text:'changed'}},{social_posts:{...post,status:'scheduled'}},{social_meta_connections:{...conn,available_accounts:[...conn.available_accounts,...conn.available_accounts]}}]){
  assert.notEqual((await scheduleFriendlySocialDraft({...args,body:input,dbGet:async(e,t,q)=>replacement[t]?[replacement[t]]:args.dbGet(e,t,q)})).status,200);
 }
 assert.equal((await scheduleFriendlySocialDraft({...args,body:input,resolvePhoto:()=>null})).status,409);
 let calls=0;assert.equal((await scheduleFriendlySocialDraft({...args,body:input,loadFreshAdminAuthorization:async()=>++calls===1?auth:null})).status,403);
 assert.equal((await previewFriendlySocialSchedule({...args,loadFreshAdminAuthorization:async()=>({...auth,role:'organizer_owner',scopeType:'all'})})).status,403);
 assert.equal(writes.length,0);
});
test('existing owner HTTP route exposes preview and explicit confirmation only',async()=>{
 const {args,writes}=fixture();const {_tenantId,email,token,...payload}=body;
 const request=(action,p)=>new Request('https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/admin?tenant=tuibile',{method:'POST',headers:{Origin:'https://2b-love.com','Content-Type':'application/json'},body:JSON.stringify({action,email,token,payload:p})});
 const r=await handleFriendlyOwner({...args,request:request('previewFriendlySocialSchedule',payload)});assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
 const prev=await r.json();assert.equal(writes.length,0);
 const s=await handleFriendlyOwner({...args,request:request('scheduleFriendlySocialDraft',{...payload,previewFingerprint:prev.previewFingerprint})});assert.equal(s.status,200);assert.equal(writes.length,1);
});

test('schedule options return only current revision and unique authorized account IDs and labels',async()=>{
 const {args,writes}=fixture();
 const input={_tenantId:'tuibile',email:body.email,token:body.token,campaignId:cid,storeRevision:2};
 const result=await readFriendlySocialScheduleOptions({...args,body:input});
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.postRevision,1);
 assert.deepEqual(result.accounts,{facebook:[{id:'123',label:'測試粉專'}],instagram:[{id:'456',label:'ig'}],threads:[{id:'789',label:'threads'}]});
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|encrypted|object_path/);
 assert.equal((await readFriendlySocialScheduleOptions({...args,body:{...input,storeRevision:1}})).status,409);
 assert.equal((await readFriendlySocialScheduleOptions({...args,body:input,resolvePhoto:()=>null})).status,409);
 assert.equal((await readFriendlySocialScheduleOptions({...args,body:input,loadFreshAdminAuthorization:async()=>({...auth,role:'organizer_owner',scopeType:'all'})})).status,403);
 const dup=await readFriendlySocialScheduleOptions({...args,body:input,dbGet:async(e,t,q)=>t==='social_meta_connections'?[{...conn,available_accounts:[...conn.available_accounts,...conn.available_accounts]}]:args.dbGet(e,t,q)});
 assert.deepEqual(dup.accounts.facebook,[]);assert.deepEqual(dup.accounts.instagram,[]);assert.equal(writes.length,0);
});
