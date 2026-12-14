import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {buildSocialWorker} from './build-social-worker.mjs';
import {allianceSource,makeApproval} from './social-review-gate.mjs';
const source=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
const patched=await buildSocialWorker(source);
const segment=patched.slice(patched.indexOf('async function socialBeginPublishAttempt('),patched.indexOf('async function routeGet('));
assert.ok(segment.includes('__friendlySocialPublishCandidate'));
const cover='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/photo/22222222-2222-4222-8222-222222222222';
const shop={id:'11111111-1111-4111-8111-111111111111',slug:'test-store',tenant_id:'tuibile',status:'active',public_consent:true,review_revision:1,name:'測試店家',city:'台中市',address:'測試路',latitude:24,longitude:120,offers:[{kind:'workshop'}],photos:[{public_consent:true,sort_order:0,object_path:'tuibile/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp'}]};
const post={id:'POST_1',campaign_id:'CAM_1',tenant_id:'tuibile',status:'publishing',scheduled_at:'2026-12-14T00:00:00Z',platforms:['facebook'],destinations:{facebookPageId:'fb-A'},facebook_text:'已審核',instagram_text:'',threads_text:'',hashtags:[],facebook_partner_ids:[],instagram_partner_ids:[],mention_status:{},image_url:cover,image_storage_path:''};
const approval=await makeApproval(allianceSource(shop,'https://2b-love.com/alliance/?shop=test-store',()=>cover),post,'owner');
assert.ok(approval);
const alliance={kind:'alliance',row:shop,approval};
function fixture({binding={kind:'legacy'},afterBinding=binding,quota=true,authError=false,revoke=false,remoteError=false,edit=false,photos=true}={}){
 const calls=[],writes=[];let reserved=false,reads=0;
 const connection={id:'META',status:'connected',available_accounts:[{pageId:'fb-A',pageName:'A',encryptedPageToken:'cipher-A',instagramAccounts:[]}]};
 const ctx=vm.createContext({URL,TextEncoder,crypto:webcrypto,console,encodeURIComponent,SOCIAL_TENANT_ID:'tuibile',
  nowIso:()=>new Date().toISOString(),genId:()=> 'PUB_1',safeJson:(v,f)=>typeof v==='string'?JSON.parse(v):v??f,
  socialStringArray:(v,a)=>v.filter(x=>a.includes(x)),socialHashtags:()=>[],
  socialDecryptToken:async(_,cipher)=>cipher==='cipher-A'?'secret-A':'secret-other',
  socialMetaConfig:()=>({base:'https://graph.facebook.com/v1'}),
  socialMetaJson:async(_,opt)=>{assert.equal(opt.method,'POST');calls.push('remote');if(remoteError)throw Error('secret-A');return {id:'photo',post_id:'remote'};},
  dbRpc:async(_,name,args)=>{
   calls.push(name);
   if(name==='claim_due_social_posts')return [post];
   if(name==='friendly_social_binding')return reserved?afterBinding:binding;
   if(name==='authorize_social_publish'){assert.equal(args.p_target,'fb-A');assert.equal(args.p_payload.texts.facebook,'已審核');assert.equal(args.p_attempt,'PUB_1');if(authError)throw Error('secret-A');reserved=true;return quota;}
   assert.fail('unexpected RPC '+name);
  },
  dbGet:async(_,table,filter)=>{
   if(table==='social_meta_connections')return [reserved&&revoke?{...connection,status:'disconnected'}:connection];
   if(table==='social_posts'&&filter.endsWith('select=*'))return [edit&&reads++>0?{...post,facebook_text:'changed'}:post];
   if(table==='social_posts'&&filter.includes('select=id'))return [];
   if(table==='social_publish_attempts')return [];
   assert.fail('unexpected query '+table);
  },
  dbInsert:async(_,table,data)=>{assert.equal(table,'social_publish_attempts');return data;},
  dbUpdateReturning:async(_,table,filter,data)=>{assert.equal(table,'social_publish_attempts');writes.push({table,filter,data});return [data];},
  dbUpdate:async(_,table,filter,data)=>{writes.push({table,filter,data});return true;}
 });
 vm.runInContext(segment,ctx);
 return {calls,writes,run:()=>ctx.cronSocialPublish({FRIENDLY_PHOTOS_ENABLED:photos?'true':'false'})};
}
test('integrated whole Worker parses; modified input rejected',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'2bl-social-integrated-'));
 try{const file=join(dir,'worker.mjs');writeFileSync(file,patched);execFileSync(process.execPath,['--check',file]);await assert.rejects(buildSocialWorker(source+'\n'),/baseline/);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('actual native cron uses mandatory binding and atomic quota before original provider',async()=>{
 for(const binding of [{kind:'legacy'},alliance]){
  const f=fixture({binding});await f.run();
  assert.deepEqual(f.calls,['claim_due_social_posts','friendly_social_binding','authorize_social_publish','friendly_social_binding','remote']);
  assert.equal(f.writes[0].data.status,'published');assert.equal(f.writes.find(x=>x.table==='social_posts').data.status,'published');
 }
});
test('native cron never bypasses denied, missing or changed authorization',async()=>{
 for(const opts of [{binding:null},{quota:false},{authError:true},{binding:alliance,afterBinding:{...alliance,row:{...shop,review_revision:2}}},{binding:alliance,photos:false},{revoke:true},{edit:true}]){
  const f=fixture(opts);await f.run();assert.ok(!f.calls.includes('remote'));assert.equal(f.writes[0].data.status,'failed');assert.equal(f.writes.find(x=>x.table==='social_posts').data.status,'failed');assert.doesNotMatch(JSON.stringify(f.writes),/secret-A/);
 }
});
test('native cron retains unknown attempt when provider outcome is ambiguous',async()=>{
 const f=fixture({remoteError:true});await f.run();assert.equal(f.calls.filter(x=>x==='remote').length,1);assert.equal(f.writes[0].data.status,'unknown');assert.doesNotMatch(JSON.stringify(f.writes),/secret-A/);
});
