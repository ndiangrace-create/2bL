import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {createHmac,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {buildSharedWorker} from './build-shared-worker.mjs';
import {taipeiDay} from './market-intel/event-contract.mjs';
import {openPostgrestMapBrowser} from './postgrest-map-browser.mjs';

// No production credentials or URL inputs. All network I/O is to the disposable runner.
const local='http://127.0.0.1:53000', dbContainer=process.env.TEST_DB_CONTAINER;
const dbSecret='isolated-postgrest-test-secret-not-production', adminSecret='isolated-admin-test-only';
const jwt=(payload,secret)=>{
 const part=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const input=part({alg:'HS256',typ:'JWT'})+'.'+part(payload);
 return input+'.'+createHmac('sha256',secret).update(input).digest('base64url');
};
const interactive=process.env.POSTGREST_REVIEW_MODE==='1';
const roleToken=role=>jwt({role,exp:Math.floor(Date.now()/1000)+(interactive?7200:600)},dbSecret);
const sql=s=>execFileSync('docker',['exec','-i',dbContainer,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','alliance_isolated'],{input:s,encoding:'utf8'});
test('combined Worker and real PostgREST: named RPCs, owner revocation, public maps and private access',async t=>{
 assert.match(dbContainer??'',/^[a-f0-9]{12,64}$/);
 const realFetch=globalThis.fetch;
 // Fixed numeric summaries only; never export response bodies, tokens or rows.
 const acceptanceMetrics={api:{}};
 const direct=(path,body,role)=>realFetch(local+path,{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+roleToken(role)}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 const mapArgs={p_city:'',p_kind:'',p_category:'',p_query:'',p_slug:'',p_after:null,p_limit:2};
 let ready=false;
 for(let i=0;i<30;i++){
  try{const r=await direct('/rpc/friendly_map_page',mapArgs,'service_role');if(r.ok){assert.deepEqual(await r.json(),[]);ready=true;break;}}catch{}
  await delay(500);
 }
 assert.ok(ready,'PostgREST RPC schema cache did not become ready');
 for(const role of [null,'anon','authenticated']){
  const r=await direct('/rpc/friendly_map_page',mapArgs,role);
  assert.ok([401,403,404].includes(r.status),'public role must not access trusted map RPC: '+r.status);
 }
 sql("insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,review_revision) values('11111111-1111-4111-8111-111111111111','tuibile','manual','Test Store','台中市','Test Address',24,120,'test-store','active',true,1); insert into friendly_alliance.contacts(store_id,internal_notes) values('11111111-1111-4111-8111-111111111111','PRIVATE STORE NOTE');");
 const mainRoot=new URL('../reviewed-main/',import.meta.url);
 const combined=await buildSharedWorker({mainSource:await readFile(new URL('worker.js',mainRoot),'utf8'),candidateSource:await readFile(new URL('../worker.js',import.meta.url),'utf8')});
 const file=new URL('.postgrest-test-'+randomUUID()+'.mjs',mainRoot);
 await writeFile(file,combined,{flag:'wx',mode:0o600});t.after(()=>unlink(file));
 const {default:worker}=await import(file.href);
 const dbToken=roleToken('service_role');
 // The Worker sees a synthetic HTTPS origin so its production storage URL
 // policy is exercised. The adapter below never sends traffic to that origin.
 const fixtureOrigin='https://2bl-isolated-storage.invalid';
 const env={SUPABASE_URL:fixtureOrigin,SUPABASE_SERVICE_ROLE_KEY:dbToken,JWT_SECRET:adminSecret,AUTH_SECRET:'isolated-legacy-only'};
 const scheduleStore='11111111-1111-4111-8111-111111111111';
 const coverId='33333333-3333-4333-8333-333333333333';
 const reviewStoreId='77777777-7777-4777-8777-777777777777',reviewCoverId='88888888-8888-4888-8888-888888888888';
 const reviewStoreName='隔離驗收社群素材店家';
 const coverBytes=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvC8ACAAdQsiIXqv+BiOh/AAA=','base64');
 const fixturePhotoPaths=new Set([[scheduleStore,coverId],[reviewStoreId,reviewCoverId]].map(([store,photo])=>'/storage/v1/object/authenticated/friendly-alliance-photos/tuibile/'+store+'/'+photo+'.webp'));
 let missingJournalPath=null;
 let storageReads=0,storageMode='valid';const uploadedPhotos=new Map();let storageWrites=0,storageDeletes=0,uploadFault='none';
 // CI and the disposable desktop launcher use real private Storage. No configurable external endpoint.
 const useRealStorage=process.env.ALLIANCE_REAL_STORAGE_TEST==='1';
 if(interactive)assert.ok(useRealStorage,'desktop review requires disposable real Storage');
 const storageLocal='http://127.0.0.1:53002';
 const storageFetch=(path,init)=>realFetch(storageLocal+path,{...init,signal:AbortSignal.timeout(8000),redirect:'error'});
 const storageHeaders={Authorization:'Bearer '+dbToken,apikey:dbToken};
 if(useRealStorage){
  // Desktop and CI must use the same real private Storage assertions.
  let available=false;
  for(let i=0;i<60;i++){
   try{const r=await storageFetch('/status');await r.body?.cancel();if(r.ok){available=true;break;}}catch{}
   await delay(1000);
  }
  assert.ok(available,'disposable Supabase Storage API did not start');
  const bucket=await storageFetch('/bucket',{method:'POST',headers:{...storageHeaders,'Content-Type':'application/json'},body:JSON.stringify({id:'friendly-alliance-photos',name:'friendly-alliance-photos',public:false,file_size_limit:2000000,allowed_mime_types:['image/webp']})});
  assert.ok(bucket.ok,'private bucket creation: '+bucket.status+' '+await bucket.text());
  for(const path of fixturePhotoPaths){
   const target=path.replace('/storage/v1/object/authenticated/','/object/');
   const created=await storageFetch(target,{method:'POST',headers:{...storageHeaders,'Content-Type':'image/webp','x-upsert':'false'},body:coverBytes});
   assert.ok(created.ok,'seed private fixture: '+created.status+' '+await created.text());
   const duplicate=await storageFetch(target,{method:'POST',headers:{...storageHeaders,'Content-Type':'image/webp','x-upsert':'false'},body:coverBytes});
   assert.ok(!duplicate.ok,'existing object must not be overwritten');await duplicate.body?.cancel();
   for(const role of ['anon','authenticated']){
    const denied=await storageFetch(path.slice('/storage/v1'.length),{headers:{Authorization:'Bearer '+roleToken(role)}});
    assert.ok(!denied.ok,'private image must not be accessible by '+role);await denied.body?.cancel();
   }
   const publicDenied=await storageFetch(target.replace('/object/','/object/public/'));
   assert.ok(!publicDenied.ok,'private bucket must not expose a public object');await publicDenied.body?.cancel();
  }
  console.log('Disposable Supabase Storage: private bucket, real seed, immutable duplicate and role denial verified');
 }
 const seen=[];
 let challengeChecks=0,allowApplication=true,challengeValid=true;
 Object.assign(env,{FRIENDLY_APPLICATION_ENABLED:'true',FRIENDLY_APPLICATION_PHOTO_ENABLED:'true',FRIENDLY_TURNSTILE_SITE_KEY:'fixture-site-key',FRIENDLY_TURNSTILE_SECRET:'fixture-secret',
  FRIENDLY_APPLICATION_LIMITER:{limit:async({key})=>{assert.equal(key,'friendly-store-application:192.0.2.1');return {success:allowApplication};}}});
 // Supabase prefixes PostgREST with /rest/v1. Translate only that path on loopback.
 // Response bodies, SQL, HTTP statuses and role enforcement remain real.
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);
  // Simulate ONLY the external challenge provider; all store reads/writes use real PostgREST.
  if(u.href==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){
   challengeChecks++;
   assert.deepEqual(JSON.parse(init.body),{secret:'fixture-secret',response:'fixture-challenge',remoteip:'192.0.2.1'});
   return Response.json({success:challengeValid,hostname:'2b-love.com',action:'friendly_store_application'});
  }
  assert.equal(u.origin,fixtureOrigin);
  if(u.pathname.startsWith('/storage/')){
   const uploadPrefix='/storage/v1/object/friendly-alliance-photos/tuibile/';
   const getPrefix='/storage/v1/object/authenticated/friendly-alliance-photos/tuibile/';
   if(init.method==='DELETE'){
    assert.ok(u.pathname.startsWith(uploadPrefix));assert.equal(init.headers.Authorization,'Bearer '+dbToken);assert.equal(init.headers.apikey,dbToken);
    const key=getPrefix+u.pathname.slice(uploadPrefix.length);
    assert.ok(uploadedPhotos.has(key));assert.ok(!fixturePhotoPaths.has(key));
    if(uploadFault==='delete-fails')return new Response(null,{status:503});
    if(useRealStorage){
     const deleted=await storageFetch(u.pathname.slice('/storage/v1'.length),init);
     if(!deleted.ok)return deleted;
     const missing=await storageFetch(key.slice('/storage/v1'.length),{headers:storageHeaders});
     assert.ok(!missing.ok,'compensated object must no longer be readable');await missing.body?.cancel();
     uploadedPhotos.delete(key);storageDeletes++;return deleted;
    }
    uploadedPhotos.delete(key);storageDeletes++;return Response.json({message:'deleted'});
   }
   if(init.method==='POST'){
    assert.ok(u.pathname.startsWith(uploadPrefix));assert.match(u.pathname.slice(uploadPrefix.length),/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/);
    assert.equal(init.headers.Authorization,'Bearer '+dbToken);assert.equal(init.headers.apikey,dbToken);
    assert.equal(init.headers['x-upsert'],'false');assert.equal(init.headers['Content-Type'],'image/webp');
    const key=getPrefix+u.pathname.slice(uploadPrefix.length);
    assert.ok(!uploadedPhotos.has(key));
    if(useRealStorage){
     const response=await storageFetch(u.pathname.slice('/storage/v1'.length),init);
     if(!response.ok)return response;
     uploadedPhotos.set(key,Buffer.from(init.body));storageWrites++;return response;
    }
    uploadedPhotos.set(key,Buffer.from(init.body));storageWrites++;
    return Response.json({Key:'synthetic-private'});
   }
   if(uploadedPhotos.has(u.pathname)){
    assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+dbToken);assert.equal(init.headers.apikey,dbToken);
    if(uploadFault==='read-fails'||uploadFault==='delete-fails')return new Response(null,{status:503});
    const data=uploadedPhotos.get(u.pathname);
    if(useRealStorage){
     const response=await storageFetch(u.pathname.slice('/storage/v1'.length),init);
     if(response.ok)assert.deepEqual(Buffer.from(await response.clone().arrayBuffer()),data,'stored bytes must match uploaded bytes');
     return response;
    }
    return new Response(data,{headers:{'Content-Type':'image/webp','Content-Length':String(data.length)}});
   }
   if(u.pathname===missingJournalPath){
    assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+dbToken);
    if(useRealStorage)return storageFetch(u.pathname.slice('/storage/v1'.length),init);
    return new Response(null,{status:404});
   }
   assert.ok(fixturePhotoPaths.has(u.pathname),'unexpected fixture photo');assert.equal(u.search,'');
   assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
   assert.equal(init.headers.Authorization,'Bearer '+dbToken);assert.equal(init.headers.apikey,dbToken);
   storageReads++;
   if(storageMode==='missing')return new Response(null,{status:404});
   if(storageMode==='invalid')return new Response('not a webp',{headers:{'Content-Type':'image/webp'}});
   if(storageMode==='withdraw'){
    sql("update friendly_alliance.photos set public_consent=false where id='"+coverId+"'");
   }
   if(useRealStorage)return storageFetch(u.pathname.slice('/storage/v1'.length),init);
   return new Response(coverBytes,{headers:{'Content-Type':'image/webp','Content-Length':String(coverBytes.length)}});
  }
  assert.ok(u.pathname.startsWith('/rest/v1/'));
  assert.equal(init.headers.Authorization,'Bearer '+dbToken);
  seen.push(u.pathname);
  if(u.pathname==='/rest/v1/rpc/friendly_register_private_photo'&&uploadFault==='stale-rpc'){
   const input=JSON.parse(init.body);
   assert.match(input.p_store,/^[a-f0-9-]{36}$/);
   sql("update friendly_alliance.stores set review_revision=review_revision+1 where id='"+input.p_store+"'");
  }
  const response=await realFetch(local+u.pathname.slice('/rest/v1'.length)+u.search,{...init,signal:AbortSignal.timeout(10000)});
  if(u.pathname==='/rest/v1/rpc/friendly_register_private_photo'&&uploadFault==='lost-rpc-response'){
   assert.equal(response.status,200);const result=await response.json();assert.equal(result.outcome,'saved');throw Error('synthetic lost response after committed SQL');
  }
  return response;
 };
 t.after(()=>{globalThis.fetch=realFetch;});
 const base='https://2bl-v7.ndiangrace.workers.dev', origin='https://2b-love.com';
 const auth={_tenantId:'tuibile',email:'owner@example.invalid',token:jwt({email:'owner@example.invalid',tenant_id:'tuibile',role:'organizer_owner',expires_at:Date.now()+(interactive?7200000:600000)},adminSecret)};
 const req=async(path,body,headers={})=>{
  const response=await worker.fetch(new Request(base+path,body===undefined?{headers}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),env,{waitUntil:()=>{}});
  return {status:response.status,json:await response.json()};
 };
 const day=taipeiDay(new Date()),offset=n=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const start=offset(4),end=offset(5),deadline=offset(2);
 const e={name:'Test Market',organizer:'Test Organizer',city:'台中市',address:'Test address',start_date:start,end_date:end,deadline,application_url:'https://example.invalid/apply',evidence:'PRIVATE SOURCE EVIDENCE',categories:['手作']};
 const source='https://www.facebook.com/groups/example/posts/123/';
 const stage={...auth,source_kind:'original',thread_month:start.slice(0,7),thread_url:source,source_text:e.evidence,events:[e]};
 const market='/market-intel/public?kind=custom&from='+day+'&to='+end;
 const map='/?action=getFriendlyMap&tenant=tuibile';
 const stores=await req(map);assert.equal(stores.status,200);assert.equal(stores.json.stores[0].name,'Test Store');assert.ok(!JSON.stringify(stores.json).includes('PRIVATE STORE NOTE'));
 // Exercise the actual combined Worker with deployed intake/venue baseline RPCs.
 const ownerPath='/friendly-alliance/admin?tenant=tuibile';
 const manage=(action,payload={},token=auth.token)=>req(ownerPath,{action,payload,email:auth.email,token});
 const intake='/friendly-shops/apply?tenant=tuibile';
 const config=await req('/friendly-shops/apply-config?tenant=tuibile',undefined,{Origin:origin});
 assert.equal(config.status,200);
 assert.deepEqual(config.json,{ready:true,site_key:'fixture-site-key',action:'friendly_store_application',photo_enabled:true});
 const application={request_id:randomUUID(),turnstile_token:'fixture-challenge',application:{
  name:'Recruitment Test Shop',city:'臺中市',address:'Recruitment Test Address',
  owner_name:'PRIVATE OWNER',email:'private-store@example.invalid',public_consent:true,
  kinds:['consignment','popup'],consignment_url:'https://example.invalid/store-form',
  venue_photo_url:'https://example.invalid/private-venue-photo',private_terms:'PRIVATE TERMS'}};
 const submit=()=>req(intake,{...application,photo_base64:coverBytes.toString('base64')},{'CF-Connecting-IP':'192.0.2.1'});
 allowApplication=false;assert.equal((await submit()).status,429);assert.equal(challengeChecks,0);
 allowApplication=true;
 // The HTTP envelope is under 16000 bytes but the existing jsonb intake
 // budget is exceeded. This must be a definite pre-intake rejection, not
 // an ambiguous 503 that traps the applicant in an uneditable retry.
 const tooLarge={...application,request_id:randomUUID(),application:{...application.application,
  description:'店'.repeat(1800),private_terms:'條'.repeat(1800),
  website:'https://example.invalid/'+'a'.repeat(1400),
  venue_photo_url:'https://example.invalid/'+'b'.repeat(1400),
  consignment_url:'https://example.invalid/'+'c'.repeat(800)}};
 assert.ok(Buffer.byteLength(JSON.stringify(tooLarge))<16000);
 const size=sql("select octet_length('"+JSON.stringify(tooLarge.application)+"'::jsonb::text);");
 assert.ok(Number(size.match(/^\s*(\d+)\s*$/m)?.[1])>14000);
 const oversize=await req(intake,tooLarge,{'CF-Connecting-IP':'192.0.2.1'});
 assert.equal(oversize.status,413);assert.deepEqual(oversize.json,{ok:false,error:'申請資料總量過大，請縮短簡介、合作條件或照片連結後再送出'});
 assert.equal(challengeChecks,0);
 assert.match(sql("select count(*) from friendly_alliance.intake_receipts where request_id='"+tooLarge.request_id+"';"),/^ *0 *$/m);
 const badPhoto=await req(intake,{...application,photo_base64:'not-a-photo'},{'CF-Connecting-IP':'192.0.2.1'});
 assert.equal(badPhoto.status,400);assert.equal(challengeChecks,0);
 // Valid RIFF magic and length alone must not allow oversized coded
 // dimensions, truncated chunks, animated or trailing payloads into intake.
 const giant=Buffer.from(coverBytes);giant.writeUInt32LE(((giant.readUInt32LE(21)&~0x3fff)|2047)>>>0,21);
 const truncated=Buffer.from(coverBytes);truncated.writeUInt32LE(0xffffffff,16);
 const animation=Buffer.from(coverBytes);animation.write('ANIM',12,'ascii');
 const trailing=Buffer.concat([coverBytes,Buffer.from('JUNK0000')]);trailing.writeUInt32LE(trailing.length-8,4);
 // The browser emits VP8X + ICCP + VP8/VP8L. Reject mismatched flags,
 // missing, malformed or duplicated ICC profiles without relaxing other checks.
 const chunk=(type,body)=>{const h=Buffer.alloc(8);h.write(type,0,'ascii');h.writeUInt32LE(body.length,4);return Buffer.concat([h,body,Buffer.alloc(body.length&1)]);};
 const riff=(...parts)=>{const v=Buffer.concat([Buffer.from('RIFF0000WEBP'),...parts]);v.writeUInt32LE(v.length-8,4);return v;};
 const canvas=Buffer.from([0x20,0,0,0,11,0,0,11,0,0]);
 const profile=Buffer.alloc(132);profile.writeUInt32BE(profile.length,0);profile.write('RGB ',16,'ascii');profile.write('acsp',36,'ascii');
 const badProfile=Buffer.from(profile);badProfile.writeUInt32BE(131,0);
 const extended=chunk('VP8X',canvas),icc=chunk('ICCP',profile),coded=coverBytes.subarray(12);
 const missingIcc=riff(extended,coded),malformedIcc=riff(extended,chunk('ICCP',badProfile),coded);
 const duplicateIcc=riff(extended,icc,icc,coded),unexpectedIcc=riff(icc,coded);
 for(const bytes of [giant,truncated,animation,trailing,missingIcc,malformedIcc,duplicateIcc,unexpectedIcc]){
  const request_id=randomUUID();
  const rejection=await req(intake,{...application,request_id,photo_base64:bytes.toString('base64')},{'CF-Connecting-IP':'192.0.2.1'});
  assert.equal(rejection.status,400,JSON.stringify(rejection.json));assert.equal(challengeChecks,0);
  assert.match(sql("select count(*) from friendly_alliance.intake_receipts where request_id='"+request_id+"';"),/^ *0 *$/m);
 }

 challengeValid=false;assert.equal((await submit()).status,422);assert.equal(challengeChecks,1);
 assert.deepEqual((await manage('readFriendlyStoreAdmin')).json.rows,[]);
 challengeValid=true;
 // The real mobile application now creates the very same store exercised by
 // the remaining integrated admin, photo, map and social lifecycle tests.
 const mapBrowser=process.env.POSTGREST_BROWSER_MAIN?await openPostgrestMapBrowser({mainRoot:process.env.POSTGREST_BROWSER_MAIN,worker,env,coverIds:[coverId,reviewCoverId]}):null;
 if(mapBrowser){
  t.after(()=>mapBrowser.close());
  const receipt=await mapBrowser.applyStore(application.application,coverBytes);
  assert.match(receipt,/^[a-f0-9-]{36}$/i);
  assert.match(sql("select count(*) from friendly_alliance.intake_receipts where source='application' and request_id='"+receipt+"';"),/^ *1 *$/m);
 }else{
  for(let i=0;i<2;i++){const res=await submit();assert.equal(res.status,202,JSON.stringify(res.json));assert.deepEqual(res.json,{accepted:true});}
 }
 assert.equal(challengeChecks,3);
 const pending=await manage('readFriendlyStoreAdmin');assert.equal(pending.status,200,JSON.stringify(pending.json));
 assert.equal(pending.json.rows.length,1);const shop=pending.json.rows[0];
 assert.equal(shop.name,application.application.name);assert.equal(shop.source,'application');assert.equal(shop.revision,0);
 assert.doesNotMatch(JSON.stringify(pending.json),/PRIVATE OWNER|private-store@example|private-venue-photo/);
 const detail=await manage('readFriendlyStoreAdmin',{storeId:shop.id});
 assert.equal(detail.status,200);assert.equal(detail.json.store.contact.email,application.application.email);
 assert.equal(detail.json.store.contact.venue_photo_url,application.application.venue_photo_url);
 const attachment=await manage('readFriendlyApplicationPhoto',{storeId:shop.id,revision:0});
 assert.equal(attachment.status,200,JSON.stringify(attachment.json));assert.equal(attachment.json.found,true);assert.equal(attachment.json.revision,0);
 assert.equal(Buffer.from(attachment.json.base64,'base64').subarray(8,12).toString(),'WEBP');
 assert.equal((await manage('readFriendlyApplicationPhoto',{storeId:shop.id,revision:0},'invalid.token.signature')).status,403);
 assert.equal((await manage('readFriendlyApplicationPhoto',{storeId:shop.id,revision:1})).status,409);
 assert.match(sql("select count(*) from friendly_alliance.application_photo_receipts where store_id='"+shop.id+"';"),/^ *1 *$/m);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_read_application_photo',{p_tenant:'tuibile',p_store:shop.id,p_revision:0},role)).status));
 assert.doesNotMatch(JSON.stringify(detail.json),/base64|photo_bytes/);
 env.FRIENDLY_APPLICATION_PHOTO_ENABLED='false';
 assert.deepEqual((await manage('readFriendlyApplicationPhoto',{storeId:shop.id,revision:0})).json,attachment.json);
 env.FRIENDLY_APPLICATION_PHOTO_ENABLED='true';
 if(mapBrowser)await mapBrowser.reviewApplicationPhoto({auth,storeId:shop.id,base64:attachment.json.base64});
 const slug=detail.json.store.slug,shopMap=map+'&slug='+encodeURIComponent(slug);
 assert.equal((await req(shopMap)).status,404);
 const storeReview=(revision,reviewAction,change)=>manage('reviewFriendlyStore',{storeId:shop.id,revision,reviewAction,change});
 assert.equal((await storeReview(0,'status',{status:'active',latitude:24.1,longitude:120.6})).json.storeStatus,'active');
 let card=await req(shopMap);assert.equal(card.status,200);assert.equal(card.json.stores[0].name,shop.name);
 assert.doesNotMatch(JSON.stringify(card.json),/private-store@example|PRIVATE OWNER|PRIVATE TERMS|private-venue-photo|store-form/);
 assert.equal((await storeReview(1,'verify_consignment_url',{url:'https://example.invalid/not-current'})).status,409);
 assert.equal((await storeReview(1,'verify_consignment_url',{url:application.application.consignment_url})).json.revision,2);
 card=await req(shopMap);assert.ok(card.json.stores[0].offers.some(o=>o.application_url===application.application.consignment_url));
 // The current-main packaged UI consumes the same real database rows.
 // Only the mapping tiles are synthetic; the Worker and all data are real.
 if(mapBrowser)await mapBrowser.store({slug,name:shop.name,applicationUrl:application.application.consignment_url});
 const beforePreview=sql("select jsonb_build_array((select count(*) from public.social_campaigns),(select count(*) from public.social_posts),(select count(*) from public.social_publish_attempts),(select count(*) from public.audit_logs))::text");
 const preview=await manage('previewFriendlySocialDraft',{storeId:shop.id,revision:2});
 assert.equal(preview.status,200,JSON.stringify(preview.json));
 assert.equal(preview.json.requiresReview,true);assert.equal(preview.json.draft.coverReady,false);
 assert.match(preview.json.draft.body,/商品寄賣/);
 assert.equal(new URL(preview.json.draft.canonicalUrl).origin,'https://2b-love.com');
 assert.doesNotMatch(JSON.stringify(preview.json),/private-store@example|PRIVATE OWNER|PRIVATE TERMS|private-venue-photo|store-form/);
 assert.equal((await manage('previewFriendlySocialDraft',{storeId:shop.id,revision:1})).status,409);
 assert.equal((await manage('previewFriendlySocialDraft',{storeId:shop.id,revision:2},'invalid.token.signature')).status,403);
 assert.equal(sql("select jsonb_build_array((select count(*) from public.social_campaigns),(select count(*) from public.social_posts),(select count(*) from public.social_publish_attempts),(select count(*) from public.audit_logs))::text"),beforePreview);
 // Draft save traverses the actual Worker, signed platform token and SQL transaction.
 const draftPlatformEmail='platform@example.invalid';
 const draftPlatformToken=jwt({email:draftPlatformEmail,tenant_id:'platform',role:'platform_super_admin',expires_at:Date.now()+600000},adminSecret);
 const draftManage=(action,payload)=>req(ownerPath,{action,payload,email:draftPlatformEmail,token:draftPlatformToken});
 assert.equal(preview.json.canSaveDraft,false);
 assert.match(preview.json.previewFingerprint,/^[a-f0-9]{64}$/);
 const draftPayload={storeId:shop.id,revision:2,previewFingerprint:preview.json.previewFingerprint};
 assert.equal((await manage('saveFriendlySocialDraft',draftPayload)).status,403);
 const platformPreview=await draftManage('previewFriendlySocialDraft',{storeId:shop.id,revision:2});
 assert.equal(platformPreview.status,200,JSON.stringify(platformPreview.json));
 assert.equal(platformPreview.json.canSaveDraft,true);
 assert.equal(platformPreview.json.previewFingerprint,draftPayload.previewFingerprint);
 assert.equal((await draftManage('saveFriendlySocialDraft',{...draftPayload,previewFingerprint:'0'.repeat(64)})).status,409);
 assert.equal((await draftManage('saveFriendlySocialDraft',{...draftPayload,body:'client replacement'})).status,400);
 const stored=await draftManage('saveFriendlySocialDraft',draftPayload);
 assert.equal(stored.status,200,JSON.stringify(stored.json));assert.equal(stored.json.outcome,'created');
 const campaignId='FAS_'+shop.id.replace(/-/g,'')+'_2',postId=campaignId+'_1';
 assert.equal(stored.json.campaignId,campaignId);assert.equal(stored.json.postId,postId);
 assert.equal(stored.json.postStatus,'draft');
 assert.match(sql("select count(*) from public.social_posts where id='"+postId+"' and status='draft' and scheduled_at is null and platforms='[]'::jsonb"),/\b1\b/);
 assert.match(sql("select count(*) from public.social_publish_attempts where post_id='"+postId+"'"),/\b0\b/);
 const afterDraft=sql("select jsonb_build_array((select count(*) from public.social_campaigns),(select count(*) from public.social_posts),(select count(*) from public.social_publish_attempts),(select count(*) from public.audit_logs))::text");
 assert.notEqual(afterDraft,beforePreview);
 assert.equal((await draftManage('saveFriendlySocialDraft',draftPayload)).json.outcome,'existing');
 assert.equal(sql("select jsonb_build_array((select count(*) from public.social_campaigns),(select count(*) from public.social_posts),(select count(*) from public.social_publish_attempts),(select count(*) from public.audit_logs))::text"),afterDraft);
 assert.equal((await storeReview(1,'status',{status:'paused'})).status,409);
 assert.equal((await storeReview(2,'public_consent',{consent:false,note:'Synthetic withdrawal'})).json.storeStatus,'paused');
 assert.equal((await req(shopMap)).status,404);
 assert.equal((await manage('previewFriendlySocialDraft',{storeId:shop.id,revision:3})).status,409);
 assert.equal((await draftManage('saveFriendlySocialDraft',draftPayload)).status,409);

 // Complete the saved-draft -> explicit review -> scheduled transaction with
 // actual named PostgREST parameters and the real photo gateway. The only
 // storage substitute is a synthetic private WebP response, never real storage.
 const coverUrl=base+'/friendly-alliance/photo/'+coverId;
 env.FRIENDLY_PHOTOS_ENABLED='true';
 sql(`insert into friendly_alliance.offers(store_id,kind) values ('${scheduleStore}','rental');
 insert into friendly_alliance.photos(id,store_id,object_path,public_consent) values ('${coverId}','${scheduleStore}','tuibile/${scheduleStore}/${coverId}.webp',true);
 insert into public.social_meta_connections(id,tenant_id,status,encrypted_user_token,available_accounts,created_by)
 values('fixture-connection','tuibile','connected','SYNTHETIC_PRIVATE_USER','[{"pageId":"123","pageName":"Fixture Page","encryptedPageToken":"SYNTHETIC_PRIVATE_PAGE"}]'::jsonb,'fixture');`);
 // A browser image must pass the same Worker + consent RPC as public visitors.
 const getPhoto=(suffix='',method='GET')=>worker.fetch(new Request(coverUrl+suffix,{method}),env,{waitUntil:()=>{}});
 const initialReads=storageReads;
 const photo=await getPhoto();
 assert.equal(photo.status,200);
 assert.equal(photo.headers.get('Content-Type'),'image/webp');
 assert.match(photo.headers.get('Cache-Control'),/no-store/);
 assert.deepEqual(Buffer.from(await photo.arrayBuffer()),coverBytes);
 assert.equal(storageReads,initialReads+1);
 assert.equal((await getPhoto('?token=forbidden')).status,404);
 assert.equal((await getPhoto('','POST')).status,405);
 assert.equal(storageReads,initialReads+1);
 env.FRIENDLY_PHOTOS_ENABLED='false';
 assert.equal((await getPhoto()).status,404);
 assert.equal(storageReads,initialReads+1);
 env.FRIENDLY_PHOTOS_ENABLED='true';
 for(const mode of ['missing','invalid','withdraw']){
  storageMode=mode;
  const denied=await getPhoto('?review='+'a'.repeat(32));
  assert.equal(denied.status,404,mode);
  assert.equal((await denied.arrayBuffer()).byteLength,0);
 }
 storageMode='valid';
 const afterWithdrawal=storageReads;
 assert.equal((await getPhoto()).status,404);
 assert.equal(storageReads,afterWithdrawal,'withdrawn photo must not reach storage');
 if(mapBrowser)await mapBrowser.storePhoto({slug:'test-store',visible:false,coverUrl});
 sql("update friendly_alliance.photos set public_consent=true where id='"+coverId+"'");
 if(mapBrowser)await mapBrowser.storePhoto({slug:'test-store',visible:true,coverUrl});
 const withCover=await draftManage('previewFriendlySocialDraft',{storeId:scheduleStore,revision:1});
 assert.equal(withCover.status,200,JSON.stringify(withCover.json));
 assert.equal(withCover.json.draft.coverUrl,coverUrl);
 const scheduleDraft=await draftManage('saveFriendlySocialDraft',{storeId:scheduleStore,revision:1,previewFingerprint:withCover.json.previewFingerprint});
 assert.equal(scheduleDraft.status,200,JSON.stringify(scheduleDraft.json));
 const scheduleCid=scheduleDraft.json.campaignId,schedulePid=scheduleDraft.json.postId;
 const scheduleInput={campaignId:scheduleCid,postRevision:1,storeRevision:1,platforms:['facebook'],destinations:{facebookPageId:'123'},scheduledAt:new Date(Math.floor((Date.now()+86400000)/60000)*60000).toISOString(),hashtags:['#友善店家']};
 const scheduleState=()=>sql("select jsonb_build_array((select to_jsonb(p) from public.social_posts p where id='"+schedulePid+"'),(select count(*) from friendly_alliance.social_approvals where post_id='"+schedulePid+"'),(select count(*) from public.social_publish_attempts where post_id='"+schedulePid+"'),(select count(*) from public.audit_logs))::text");
 const untouched=scheduleState();
 assert.equal((await manage('previewFriendlySocialSchedule',scheduleInput)).status,403);
 assert.equal((await draftManage('previewFriendlySocialSchedule',{...scheduleInput,destinations:{facebookPageId:'999'}})).status,409);
 const schedulePreview=await draftManage('previewFriendlySocialSchedule',scheduleInput);
 assert.equal(schedulePreview.status,200,JSON.stringify(schedulePreview.json));
 assert.equal(schedulePreview.json.review.coverUrl,coverUrl);
 assert.equal(schedulePreview.json.review.labels.facebook,'Fixture Page');
 assert.doesNotMatch(JSON.stringify(schedulePreview.json),/SYNTHETIC_PRIVATE|encrypted|object_path/);
 assert.equal(scheduleState(),untouched);
 const confirmInput={...scheduleInput,previewFingerprint:schedulePreview.json.previewFingerprint};
 assert.equal((await draftManage('scheduleFriendlySocialDraft',{...confirmInput,hashtags:['#changed']})).status,409);
 sql("update friendly_alliance.photos set public_consent=false where id='"+coverId+"'");
 assert.equal((await draftManage('scheduleFriendlySocialDraft',confirmInput)).status,409);
 assert.equal(scheduleState(),untouched);
 sql("update friendly_alliance.photos set public_consent=true where id='"+coverId+"'");
 const freshSchedule=await draftManage('previewFriendlySocialSchedule',scheduleInput);
 assert.equal(freshSchedule.status,200,JSON.stringify(freshSchedule.json));
 if(mapBrowser){
  await mapBrowser.socialSchedule({auth:{email:draftPlatformEmail,token:draftPlatformToken},scheduledAt:scheduleInput.scheduledAt,
   checkUntouched:()=>assert.equal(scheduleState(),untouched),
   checkScheduled:()=>assert.match(sql("select count(*) from public.social_posts where id='"+schedulePid+"' and status='scheduled' and revision=2"),/\b1\b/)});
 }else{
  const confirmedSchedule=await draftManage('scheduleFriendlySocialDraft',{...scheduleInput,previewFingerprint:freshSchedule.json.previewFingerprint});
  assert.equal(confirmedSchedule.status,200,JSON.stringify(confirmedSchedule.json));
  assert.equal(confirmedSchedule.json.postStatus,'scheduled');assert.equal(confirmedSchedule.json.revision,2);
 }
 assert.match(sql("select count(*) from public.social_posts where id='"+schedulePid+"' and status='scheduled' and revision=2 and destinations->>'facebookPageId'='123'"),/\b1\b/);
 assert.match(sql("select count(*) from friendly_alliance.social_approvals where post_id='"+schedulePid+"' and post_revision=2 and store_revision=1 and approval->>'reviewer_id'='87654321-4321-4321-8321-abcdef012345' and reviewed_payload->'targets'->>'facebook'='123'"),/\b1\b/);
 assert.match(sql("select count(*) from public.social_publish_attempts where post_id='"+schedulePid+"'"),/\b0\b/);
 const afterSchedule=scheduleState();
 assert.equal((await draftManage('scheduleFriendlySocialDraft',confirmInput)).status,409);
 assert.equal(scheduleState(),afterSchedule);
 for(const role of ['anon','authenticated']){
  const denied=await direct('/rpc/friendly_schedule_reviewed_post',{p_campaign:scheduleCid,p_item:{},p_expected_revision:2,p_store_revision:1,p_reviewed:{},p_approval:{},p_actor_email:'fixture'},role);
  assert.ok([401,403,404].includes(denied.status));
 }
 assert.ok(seen.includes('/rest/v1/rpc/friendly_schedule_reviewed_post'));
 // Cross-module guard: an approved scheduled post must not regain authorization
 // after the store is corrected and re-approved. Use the real PostgREST RPC.
 const approvalText=sql("select reviewed_payload::text from friendly_alliance.social_approvals where post_id='"+schedulePid+"' and post_revision=2").split('\n').map(s=>s.trim()).find(s=>s.startsWith('{'));
 assert.ok(approvalText,'persisted review payload missing');
 const originalApproval=JSON.parse(approvalText);
 const attemptId='PROFILE_REVIEW_GUARD';
 const authz={p_tenant:'tuibile',p_campaign:scheduleCid,p_post:schedulePid,p_platform:'facebook',p_attempt:attemptId,p_count:1,p_payload:originalApproval,p_target:'123'};
 const claimed=()=>sql("update public.social_posts set status='publishing' where id='"+schedulePid+"'; insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status,attempt_count) values ('"+attemptId+"','tuibile','"+schedulePid+"','facebook','"+attemptId+"','processing',1)");
 const cleanupClaim=(status='scheduled')=>sql("delete from friendly_alliance.social_daily_reservations where attempt_id='"+attemptId+"'; delete from public.social_publish_attempts where id='"+attemptId+"'; update public.social_posts set status='"+status+"' where id='"+schedulePid+"'");
 const authorize=async()=>{const r=await direct('/rpc/authorize_social_publish',authz,'service_role');assert.equal(r.status,200,await r.clone().text());return r.json();};
 claimed();
 try{
  assert.equal(await authorize(),true,'control: current persisted approval can reserve');
  assert.match(sql("select count(*) from friendly_alliance.social_daily_reservations where attempt_id='"+attemptId+"'"),/\b1\b/);
 }finally{cleanupClaim();}
 const correctScheduleStore=(revision,reviewAction,change)=>manage('reviewFriendlyStore',{storeId:scheduleStore,revision,reviewAction,change});
 assert.equal((await correctScheduleStore(1,'status',{status:'paused'})).json.revision,2);
 assert.equal((await correctScheduleStore(2,'correct_profile',{name:'Test Store',city:'臺中市',address:'Test Address',hours:'09:00–18:00',store_type:'',description:'Corrected fixture introduction',website:'',categories:[],note:'Synthetic profile correction'})).json.revision,3);
 assert.equal((await correctScheduleStore(3,'public_consent',{consent:true,note:'Synthetic renewed consent'})).json.revision,4);
 assert.equal((await correctScheduleStore(4,'status',{status:'active',latitude:24,longitude:120})).json.revision,5);
 assert.equal((await draftManage('previewFriendlySocialDraft',{storeId:scheduleStore,revision:1})).status,409);
 const correctedPreview=await draftManage('previewFriendlySocialDraft',{storeId:scheduleStore,revision:5});
 assert.equal(correctedPreview.status,200,JSON.stringify(correctedPreview.json));
 assert.notEqual(correctedPreview.json.previewFingerprint,withCover.json.previewFingerprint);
 claimed();
 try{
  assert.equal(await authorize(),false,'re-approved store must not authorize old social review');
  assert.match(sql("select count(*) from friendly_alliance.social_daily_reservations where attempt_id='"+attemptId+"'"),/\b0\b/);
  assert.throws(()=>sql("update public.social_posts set status='scheduled' where id='"+schedulePid+"'"),/alliance_review_required/,'stale review must also fail the deferred schedule guard');
 }finally{cleanupClaim('cancelled');}
 // New audited photo consent flow: only managed IDs are disclosed to owners.
 const photoAdmin=await manage('readFriendlyStoreAdmin',{storeId:scheduleStore});
 assert.equal(photoAdmin.status,200);assert.deepEqual(photoAdmin.json.store.photos,[{id:coverId,consent:true,sort_order:0}]);
 assert.doesNotMatch(JSON.stringify(photoAdmin.json.store.photos),/object_path|tuibile\//);
 const photoPreview={storeId:scheduleStore,photoId:coverId,revision:5};
 const beforePrivateReads=storageReads;
 assert.equal((await manage('previewFriendlyStorePhoto',photoPreview,'invalid.token.signature')).status,403);
 assert.equal((await manage('previewFriendlyStorePhoto',{...photoPreview,photoId:reviewCoverId})).status,404);
 assert.equal((await manage('previewFriendlyStorePhoto',{...photoPreview,revision:4})).status,409);
 assert.equal(storageReads,beforePrivateReads);
 const ownerPhoto=await manage('previewFriendlyStorePhoto',photoPreview);
 assert.equal(ownerPhoto.status,200,JSON.stringify(ownerPhoto.json));
 assert.equal(ownerPhoto.json.base64,coverBytes.toString('base64'));
 assert.ok(!JSON.stringify(ownerPhoto.json).includes('object_path'));
 const photoChange={photo_id:coverId,consent:false,note:'Synthetic photo withdrawal',confirmed:true};
 const photoRpc={p_tenant:'tuibile',p_actor:'12345678-1234-4234-8234-123456789abc',p_store:scheduleStore,p_expected_revision:5,p_change:photoChange};
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_review_photo_consent',photoRpc,role)).status));
 assert.equal((await correctScheduleStore(4,'photo_consent',photoChange)).status,409);
 assert.equal((await correctScheduleStore(5,'photo_consent',{...photoChange,confirmed:false})).status,400);
 assert.equal((await correctScheduleStore(5,'photo_consent',{...photoChange,photo_id:reviewCoverId})).status,400);
 if(mapBrowser){
  await mapBrowser.reviewPhotoConsent({auth,storeId:scheduleStore,name:'Test Store',photoId:coverId,coverUrl});
 }else{
  assert.equal((await correctScheduleStore(5,'photo_consent',photoChange)).json.revision,6);
  const before=storageReads;assert.equal((await getPhoto()).status,404);assert.equal(storageReads,before);
  assert.equal((await correctScheduleStore(6,'photo_consent',{...photoChange,consent:true})).status,409);
  assert.equal((await correctScheduleStore(6,'status',{status:'paused'})).json.revision,7);
  assert.equal((await correctScheduleStore(7,'photo_consent',{...photoChange,consent:true})).json.revision,8);
  assert.equal((await getPhoto()).status,404);
  assert.equal((await correctScheduleStore(8,'status',{status:'active',latitude:24,longitude:120})).json.revision,9);
 }
 assert.equal((await getPhoto()).status,200);
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:scheduleStore})).json.store.revision,9);
 assert.match(sql("select count(*) from friendly_alliance.review_log where store_id='"+scheduleStore+"' and action='photo_consent'"),/\b2\b/);
 const batch={source:'import',rows:[
  {request_id:randomUUID(),shop:{name:'Import Test Shop',city:'臺中市',address:'Import Test Address',phone:'0900000000'}},
  {request_id:randomUUID(),shop:{name:'Invalid Test Shop',city:'Invalid',address:'Invalid Test Address'}},
  {request_id:randomUUID(),shop:{name:application.application.name,city:application.application.city,address:application.application.address,email:'must-not-overwrite@example.invalid'}}
 ]};
 const added=await manage('addFriendlyStoreRows',batch);assert.equal(added.status,200,JSON.stringify(added.json));
 assert.deepEqual(added.json.rows.map(r=>r.outcome),['added','invalid','duplicate']);
 const replayed=await manage('addFriendlyStoreRows',batch);assert.deepEqual(replayed.json.rows.map(r=>r.outcome),['replayed','invalid','replayed']);
 const imported=await manage('readFriendlyStoreAdmin');assert.equal(imported.json.rows.length,1);
 const importRow=imported.json.rows[0];assert.equal(importRow.name,'Import Test Shop');assert.equal(importRow.consent,false);
 const importDetail=await manage('readFriendlyStoreAdmin',{storeId:importRow.id});
 assert.equal(importDetail.json.store.contact.phone,'0900000000');
 assert.equal((await manage('reviewFriendlyStore',{storeId:importRow.id,revision:0,reviewAction:'status',change:{status:'active',latitude:24,longitude:120}})).status,422);
 const unchanged=await manage('readFriendlyStoreAdmin',{storeId:shop.id});
 assert.equal(unchanged.json.store.contact.email,application.application.email);
 for(const role of ['anon','authenticated']){
  const denied=await direct('/rpc/friendly_store_admin_read',{p_tenant:'tuibile',p_actor:'12345678-1234-4234-8234-123456789abc',p_status:'pending',p_after:null,p_limit:10,p_id:shop.id},role);
  assert.ok([401,403,404].includes(denied.status));
 }
 if(mapBrowser){
  const findStore=async(name,status)=>{
   const list=await manage('readFriendlyStoreAdmin',{storeStatus:status});
   assert.equal(list.status,200,JSON.stringify(list.json));
   return list.json.rows.find(r=>r.name===name);
  };
  const publicStore=async(name)=> (await req(map)).json.stores.find(r=>r.name===name);
  const beforeCopy=sql("select count(*) from public.social_posts;");
  await mapBrowser.storeLifecycle({auth,
   checkPending:async name=>{assert.ok(await findStore(name,'pending'));assert.equal(await publicStore(name),undefined);},
   checkActive:async(name,url)=>{assert.ok(await findStore(name,'active'));const card=await publicStore(name);assert.ok(card);assert.ok(card.offers.some(o=>o.application_url===url));assert.doesNotMatch(JSON.stringify(card),/PRIVATE BROWSER OWNER|browser-store@example/);return card.slug;},
   checkPaused:async name=>{assert.ok(await findStore(name,'paused'));assert.equal(await publicStore(name),undefined);},
   checkImport:async(name,stored)=>{assert.equal(Boolean(await findStore(name,'pending')),stored);assert.equal(await publicStore(name),undefined);},
   checkImportedPublic:async(name,phone,url)=>{
    assert.ok(await findStore(name,'active'));
    const card=await publicStore(name);assert.ok(card);
    assert.ok(!JSON.stringify(card).includes(phone),'imported private telephone must not leak');
    if(url){
     assert.ok(card.offers.some(o=>o.application_url===url));
     assert.ok(card.offers.some(o=>o.kind==='consignment'&&o.benefit==='Imported discount'&&o.public_terms==='Public import terms'));
     assert.ok(card.offers.some(o=>o.kind==='rental'&&o.public_terms==='Public rental import'));
     assert.doesNotMatch(JSON.stringify(card),/PRIVATE IMPORT OFFER/);
    }
    return card.slug;
   }
  });
  assert.equal(sql("select count(*) from public.social_posts;"),beforeCopy,'copying must not create a post');
 }
 assert.equal((await manage('readFriendlyStoreAdmin',{},'invalid.token.signature')).status,403);
 assert.equal((await req('/market-intel/stage',{...stage,token:'invalid'})).status,403);
 const first=await req('/market-intel/stage',stage);assert.equal(first.status,200,JSON.stringify(first.json));const eventId=first.json.rows[0].id;
 assert.equal(first.json.rows[0].outcome,'staged');
 const repeat=await req('/market-intel/stage',stage);assert.equal(repeat.json.rows[0].id,eventId);assert.equal(repeat.json.rows[0].outcome,'duplicate');
 assert.deepEqual((await req(market)).json.rows,[]);
 const inbox=await req('/market-intel/inbox',{...auth,reviewStatus:'pending'});assert.equal(inbox.status,200);assert.equal(inbox.json.rows[0].record.evidence,e.evidence);
 const change={public_consent:true,source_verified:true,location_verified:true,application_verified_url:e.application_url,source_verified_url:source,verified_start_date:start,verified_end_date:end,verified_address:e.address,verified_city:e.city,latitude:24.1,longitude:120.6,recruitment_status:'open'};
 const review=(revision,action,change={})=>req('/market-intel/review',{...auth,eventId,revision,action,change});
 assert.equal((await review(0,'approve',change)).json.reviewStatus,'active');
 const published=await req(market+'&limit=1');assert.equal(published.status,200);assert.equal(published.json.rows[0].application_url,e.application_url);assert.equal(published.json.next,null);assert.ok(!JSON.stringify(published.json).includes(e.evidence));
 assert.equal((await review(0,'pause')).status,409);
 assert.equal((await review(1,'pause')).json.reviewStatus,'paused');
 assert.deepEqual((await req(market)).json.rows,[]);
 // SQLSTATE 22023 must survive the actual Worker's PostgREST error wrapper.
 assert.equal((await review(2,'correct',{deadline:offset(10)})).status,400);
 assert.equal((await review(2,'correct',{fee:'500'})).json.reviewStatus,'pending');
 assert.equal((await review(3,'approve',change)).json.reviewStatus,'active');
 assert.equal((await req(market)).json.rows[0].fee,'500');

 // Exercise actual monthly admin controls; only Workers AI inference is a
 // deterministic fixture. No requests to Meta, AI providers or production.
 if(mapBrowser){
  const events=['A','B'].map(suffix=>({...e,name:'Browser Market '+suffix,address:'Browser address '+suffix,
   application_url:'https://example.invalid/browser-'+suffix,comment_url:source,fee:'650',
   evidence:'Browser Market '+suffix+' '+start+' '+end+' 招募 650 元'}));
  let aiCalls=0;
  env.AI={run:async(_model,input)=>{
   const raw=JSON.parse(input.messages[1].content).source_text;
   const event=events.find(x=>x.evidence===raw);
   assert.ok(event,'unexpected AI fixture input');aiCalls++;
   return {response:{events:[event]}};
  }};
  const list=async status=>(await req('/market-intel/inbox',{...auth,reviewStatus:status})).json.rows;
  const names=events.map(x=>x.name);
  const matching=rows=>rows.filter(x=>names.includes(x.record.name));
  const visible=async()=>(await req(market)).json.rows.filter(x=>names.includes(x.name));
  // Verify the partition after reject/reopen rather than requiring both receipts
  // to remain paused. Confirm original IDs, evidence, URLs and revisions.
  const receiptTransition=(match,publicRows)=>async(before,target,status,delta)=>{
   const partitions=await Promise.all(['pending','active','paused','rejected'].map(async key=>[key,match(await list(key))]));
   const found=partitions.flatMap(([key,rows])=>rows.map(row=>({key,row})));
   assert.equal(found.length,before.length);
   for(const prior of before){
    const hits=found.filter(({row})=>row.id===prior.id);
    assert.equal(hits.length,1,'receipt identity must survive transition');
    const {key,row}=hits[0],changed=prior.record.name===target;
    assert.equal(key,changed?status:'paused');
    assert.equal(row.revision,prior.revision+(changed?delta:0));
    assert.deepEqual(row.record,prior.record,'original evidence and application URL must survive');
   }
   assert.equal((await publicRows()).length,0,'reject/reopen must never publish');
  };
  try{
   await mapBrowser.monthlyBatch({auth,source,events,existingMarketName:e.name,
    checkPending:async staged=>{
     assert.equal(matching(await list('pending')).length,staged?2:0);
     assert.equal((await visible()).length,0);
    },
    checkActive:async()=>{
     assert.equal(matching(await list('active')).length,2);
     assert.deepEqual((await visible()).map(x=>x.application_url).sort(),events.map(x=>x.application_url).sort());
    },
    checkPaused:async()=>{
     const rows=matching(await list('paused'));
     assert.equal(rows.length,2);
     assert.equal((await visible()).length,0);
     return rows;
    },checkReceiptTransition:receiptTransition(matching,visible)});
   assert.equal(aiCalls,2);
  }finally{delete env.AI;}
  // Missing AI binding must not block the same human-review lifecycle.
  const fallbackEvents=events.map(x=>({...x,name:'Manual '+x.name,address:'Manual '+x.address,
   evidence:'Manual '+x.evidence,application_url:x.application_url+'-manual'}));
  const labeled=fallbackEvents[0];
  labeled.evidence=[['活動名稱',labeled.name],['主辦單位',labeled.organizer],['縣市',labeled.city],['地址',labeled.address],['開始日期',labeled.start_date],['結束日期',labeled.end_date],['招募截止',labeled.deadline],['報名網址',labeled.application_url],['費用',labeled.fee],['類別',labeled.categories.join('、')]].map(([k,v])=>k+'：'+v).join('\n');
  const fallbackNames=new Set(fallbackEvents.map(x=>x.name));
  const fallbackMatching=rows=>rows.filter(x=>fallbackNames.has(x.record.name));
  const fallbackVisible=async()=>(await req(market)).json.rows.filter(x=>fallbackNames.has(x.name));
  await mapBrowser.monthlyBatch({auth,source,events:fallbackEvents,existingMarketName:e.name,manualFallback:true,
   checkPending:async staged=>{
    assert.equal(fallbackMatching(await list('pending')).length,staged?2:0);
    assert.equal((await fallbackVisible()).length,0);
   },
   checkActive:async()=>{
    assert.equal(fallbackMatching(await list('active')).length,2);
    assert.deepEqual((await fallbackVisible()).map(x=>x.application_url).sort(),fallbackEvents.map(x=>x.application_url).sort());
   },
   checkPaused:async()=>{
    const rows=fallbackMatching(await list('paused'));
    assert.equal(rows.length,2);
    assert.equal((await fallbackVisible()).length,0);
    return rows;
   },checkReceiptTransition:receiptTransition(fallbackMatching,fallbackVisible)});
  assert.equal(aiCalls,2,'manual fallback must not make another AI call');
 }

 // Own-session location management and public feed traverse the same combined
 // Worker and the atomic package above. Only disposable session rows are used.
 const ownId='HTTP-own-fixture';
 // Extend only the disposable fixture schema for the original public detail API.
 sql(`alter table public.sessions add column type text, add column fee integer, add column deposit integer, add column basic_equip text, add column equip_json text;
 insert into public.sessions(id,tenant_id,name,organizer,venue,region,status,force_cancel,dates_json,private_note,type,fee,deposit,basic_equip,equip_json)
 values ('${ownId}','tuibile','自家測試場次','兔彼樂','場地一','台中','報名中',false,'[{"date":"${offset(1)}","fee":650},{"date":"${offset(3)}","fee":850}]','PRIVATE OWN NOTE','市集場次',1500,500,'隔離主辦提供桌椅','{"燈":{"open":true,"price":80,"maxPerStall":2},"隔離關閉設備":{"open":false,"price":999}}');`);
 const own='/market-intel/own-public?kind=custom&from='+day+'&to='+end;
 const ownRead=(token=auth.token)=>req('/market-intel/own-location-read',{...auth,token,sessionId:ownId});
 const locationChange={verified:true,verified_venue:'場地一',verified_region:'台中',city:'台中市',address:'Fixture address',latitude:24.1,longitude:120.6};
 const ownReview=(revision,action,change,token=auth.token)=>req('/market-intel/own-location-review',{...auth,token,sessionId:ownId,revision,action,change});
 assert.equal((await ownRead('invalid')).status,403);
 const initialOwn=await ownRead();assert.equal(initialOwn.status,200,JSON.stringify(initialOwn.json));
 assert.equal(initialOwn.json.revision,0);assert.equal(initialOwn.json.location,null);
 assert.doesNotMatch(JSON.stringify(initialOwn.json),/PRIVATE OWN NOTE/);
 assert.deepEqual((await req(own)).json.rows,[]);
 const activated=await ownReview(0,'verify',locationChange);
 assert.equal(activated.status,200,JSON.stringify(activated.json));assert.equal(activated.json.enabled,true);
 const ownMap=await req(own);assert.equal(ownMap.status,200,JSON.stringify(ownMap.json));
 assert.deepEqual(ownMap.json.rows.map(r=>r.id),[ownId]);
 assert.deepEqual(ownMap.json.rows[0].dates,[offset(1),offset(3)]);
 assert.equal(ownMap.json.rows[0].application_url,'https://2b-love.com/?page=session&ses='+ownId);
 assert.doesNotMatch(JSON.stringify(ownMap.json),/PRIVATE OWN NOTE|reviewed_by|actor_id/);
 assert.deepEqual((await req('/market-intel/own-public?kind=custom&from='+offset(2)+'&to='+offset(2))).json.rows,[]);
 // Verify the shared release, not just the isolated market Worker, reuses the
 // registration availability helper and never exposes the private schedule.
 assert.equal(ownMap.json.rows[0].recruitment_status,'unknown');
 assert.deepEqual((await req(own+'&recruiting=true')).json.rows,[]);
 sql('alter table public.sessions add column registration_schedule_json jsonb');
 const availability=async(recruiting=false)=>{
  const r=await req(own+(recruiting?'&recruiting=true':''));
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.doesNotMatch(JSON.stringify(r.json),/registration_schedule_json|openAt|closeAt/);
  return r.json.rows;
 };
 assert.equal((await availability())[0].recruitment_status,'open');
 assert.equal((await availability(true)).length,1);
 const clock=Date.now(),iso=h=>new Date(clock+h*3600000).toISOString();
 const window=(a,b)=>({openAt:iso(a),closeAt:iso(b)});
 const schedule=windows=>sql("update public.sessions set registration_schedule_json=$schedule$"+JSON.stringify({enabled:true,windows})+"$schedule$::jsonb where id='"+ownId+"'");
 for(const windows of [[window(24,48)],[window(-48,-24),window(24,48)],[window(-48,-24)]]){
  schedule(windows);
  assert.equal((await availability())[0].recruitment_status,'closed');
  assert.deepEqual(await availability(true),[]);
 }
 schedule([window(-24,24)]);
 assert.equal((await availability(true))[0].recruitment_status,'open');
 // A full source page of expired, otherwise eligible sessions precedes the match.
 sql(`insert into public.sessions(id,tenant_id,name,organizer,venue,region,status,force_cancel,dates_json,private_note)
 select 'HTTP-empty-'||lpad(i::text,3,'0'),'tuibile','Expired source fixture','兔彼樂','場地一','台中','報名中',false,'["2000-01-01"]','PRIVATE SPARSE NOTE'
 from generate_series(1,120) i;
 insert into friendly_alliance.own_session_locations(session_id,tenant_id,verified_venue,verified_region,city,address,latitude,longitude,enabled,revision,reviewed_by)
 select id,'tuibile','場地一','台中','台中市','Expired fixture',24.1,120.6,true,1,'11111111-1111-4111-8111-111111111111'
 from public.sessions where id like 'HTTP-empty-%';`);
 try{
  // Compare the same disposable source with and without date bounds.
  // Unfiltered RPC is the prior paging strategy, not a production baseline.
  if(!interactive){
   const samples=[];
   for(let sample=0;sample<3;sample++){
    const measure=async filtered=>{
     let after='HTTP-empty-000',requests=0,bytes=0,expired=0,found=false;
     const started=performance.now();
     for(let page=0;page<10;page++){
      const response=await direct('/rpc/friendly_own_location_page',{
       p_tenant:'tuibile',p_after:after,p_limit:30,...(filtered?{p_from:day,p_to:end}:{})
      },'service_role');
      const raw=await response.text();requests++;bytes+=Buffer.byteLength(raw);
      assert.equal(response.status,200,raw);
      const rows=JSON.parse(raw);
      assert.ok(Array.isArray(rows)&&rows.length<=30);
      for(const row of rows){
       assert.ok(row.session.id>after,'cursor must progress');
       after=row.session.id;
       if(after.startsWith('HTTP-empty-'))expired++;
       if(after===ownId)found=true;
      }
      if(found||rows.length<30)break;
     }
     assert.ok(found,'eligible source must not disappear');
     return {requests,bytes,expired,elapsedMs:Math.round(performance.now()-started)};
    };
    const unfiltered=await measure(false),filtered=await measure(true);
    assert.equal(unfiltered.expired,120);
    assert.ok(unfiltered.requests>=5);
    assert.equal(filtered.expired,0);
    assert.equal(filtered.requests,1);
    assert.ok(filtered.bytes<unfiltered.bytes,'date bounds must reduce transferred source payload');
    samples.push({unfiltered,filtered});
   }
   acceptanceMetrics.ownDatePrefilter={expiredFixtures:120,samples};
   console.log('2BL isolated own date prefilter '+JSON.stringify(acceptanceMetrics.ownDatePrefilter));
  }
  const before=seen.length;
  const bounded=await req(own+'&limit=10');
  assert.equal(seen.slice(before).filter(p=>p.endsWith('/rpc/friendly_own_location_page')).length,1,'one source RPC for the eligible first page');
  assert.equal(bounded.status,200,JSON.stringify(bounded.json));
  assert.deepEqual(bounded.json.rows.map(r=>r.id),[ownId]);
  assert.equal(bounded.json.next,null);
  const continued=await req(own+'&limit=10&after='+ownId);
  assert.equal(continued.status,200,JSON.stringify(continued.json));
  assert.deepEqual(continued.json.rows,[]);
  assert.equal(continued.json.next,null);
  const sparse=await req(own);
  assert.equal(sparse.status,200,JSON.stringify(sparse.json));
  assert.deepEqual(sparse.json.rows.map(r=>r.id),[ownId]);
  assert.equal(sparse.json.next,null);
  assert.doesNotMatch(JSON.stringify(sparse.json),/PRIVATE SPARSE NOTE|Expired fixture/);
  if(mapBrowser)await mapBrowser.combined({from:day,to:end,marketName:e.name,marketUrl:e.application_url,ownId});
 }finally{sql("delete from public.sessions where id like 'HTTP-empty-%'");}


 // Scale fixture: 250 public shops across two cities, 50 paused and 50 other
 // tenant shops. Each has one public and one private photo; no storage fetch.
 // Keep fixtures out of the interactive menu and clean them before other tests.
 if(!interactive){
  const marker='2BL-LOAD-FIXTURE';
  try{
   sql(`insert into friendly_alliance.stores(tenant_id,source,name,city,address,latitude,longitude,product_categories,slug,status,public_consent)
    select case when n>300 then 'other' else 'tuibile' end,'import','2BL-LOAD-FIXTURE '||n,
    case when n%2=0 then '臺中市' else '高雄市' end,'Synthetic address '||n,24,120,array['紙品'],
    'load-fixture-'||n,case when n between 251 and 300 then 'paused' else 'active' end,true
    from generate_series(1,350) n;
    insert into friendly_alliance.contacts(store_id,internal_notes)
    select id,'LOAD_PRIVATE_CONTACT' from friendly_alliance.stores where slug like 'load-fixture-%';
    insert into friendly_alliance.offers(store_id,kind,private_terms)
    select id,'popup','LOAD_PRIVATE_TERMS' from friendly_alliance.stores where slug like 'load-fixture-%';
    insert into friendly_alliance.photos(id,store_id,object_path,public_consent,sort_order)
    select photo,id,'tuibile/'||id::text||'/'||photo::text||'.webp',consent,ord
    from (select s.id,gen_random_uuid() photo,v.consent,v.ord
    from friendly_alliance.stores s cross join (values(true,0),(false,1)) v(consent,ord)
    where s.slug like 'load-fixture-%') f;
    analyze friendly_alliance.stores; analyze friendly_alliance.photos; analyze friendly_alliance.offers;`);
   const filtered=map+'&city='+encodeURIComponent('台中市')+'&kind=popup&category='+encodeURIComponent('紙品')+'&q='+marker+'&limit=30';
   const samples=[],ids=new Set(),names=new Set();let cursor=null;
   for(let page=0;page<5;page++){
    const before=seen.length,started=performance.now();
    const res=await req(filtered+(cursor?'&after='+cursor:''));
    assert.equal(res.status,200,JSON.stringify(res.json));
    assert.equal(seen.length-before,1,'one database round trip per filtered page');
    assert.equal(res.json.stores.length,page===4?5:30);
    const payload=JSON.stringify(res.json);
    assert.doesNotMatch(payload,/LOAD_PRIVATE_CONTACT|LOAD_PRIVATE_TERMS|object_path/);
    for(const shop of res.json.stores){
     assert.equal(shop.city,'臺中市');
     assert.ok(shop.offers.some(o=>o.kind==='popup'));
     assert.equal(shop.photos.length,1,'only one consented public photo');
     assert.ok(!ids.has(shop.id),'no overlapping pages');
     ids.add(shop.id);names.add(shop.name);
    }
    cursor=res.json.next_cursor;
    assert.equal(Boolean(cursor),page<4);
    if(cursor)assert.equal(cursor,res.json.stores.at(-1).id);
    samples.push({elapsedMs:Math.round(performance.now()-started),bytes:Buffer.byteLength(payload),dbRequests:seen.length-before,rows:res.json.stores.length});
   }
   assert.equal(ids.size,125);
   for(let n=2;n<=250;n+=2)assert.ok(names.has(marker+' '+n));
   acceptanceMetrics.scaledMap={stores:350,photos:700,matched:125,samples};
   console.log('2BL isolated scaled map '+JSON.stringify(acceptanceMetrics.scaledMap));
   if(mapBrowser)await mapBrowser.scaledStores({marker,names,pause:async({id,name})=>{
    assert.match(id,/^[0-9a-f-]{36}$/i);
    assert.match(name,/^2BL-LOAD-FIXTURE \d+$/);
    // Simulate a second authorized administrator pausing an already visible
    // fixture. No production data or external traffic.
    sql("update friendly_alliance.stores set status='paused' where id='"+id+"' and slug like 'load-fixture-%' and tenant_id='tuibile'");
    assert.match(sql("select count(*) from friendly_alliance.stores where id='"+id+"' and status='paused'"),/^\s*1\s*$/m);
   }});
  }finally{
   sql("delete from friendly_alliance.stores where slug like 'load-fixture-%'");
   assert.match(sql("select count(*) from friendly_alliance.stores where slug like 'load-fixture-%'"),/^\s*0\s*$/m);
  }
 }

 // Report real isolated API samples, not production latency or a speed-up claim.
 for(const [name,path] of [['stores',map],['externalEvents',market],['ownEvents',own]]){
  const samples=[];
  for(let i=0;i<3;i++){
   const before=seen.length,started=performance.now();
   const response=await worker.fetch(new Request(base+path),env,{waitUntil:()=>{}});
   assert.equal(response.status,200);
   const bytes=Buffer.byteLength(await response.text());
   const dbRequests=seen.length-before;
   // Each public first page currently needs one bounded DB request. Prevent N+1 regressions.
   assert.equal(dbRequests,1,name+' first-page database round trips');
   assert.ok(bytes>0&&bytes<65536,name+' synthetic first-page payload');
   samples.push({elapsedMs:Math.round(performance.now()-started),bytes,dbRequests});
  }
  acceptanceMetrics.api[name]=samples;
  console.log('2BL isolated API samples '+JSON.stringify({name,samples}));
 }

 assert.equal(Object.hasOwn((await ownRead()).json.session,'registration_schedule_json'),false);
 assert.equal((await ownRead()).json.revision,1,'registration windows must not invalidate verified location');
 assert.equal((await ownReview(0,'pause',{})).status,409);
 assert.equal((await ownReview(1,'pause',{})).json.enabled,false);
 assert.deepEqual((await req(own)).json.rows,[]);
 assert.equal((await ownReview(2,'verify',locationChange)).json.revision,3);
 sql(`update public.sessions set venue='場地二' where id='${ownId}'; update public.sessions set venue='場地一' where id='${ownId}';`);
 assert.equal((await ownRead()).json.location.enabled,false);
 assert.deepEqual((await req(own)).json.rows,[]);
 assert.equal((await ownReview(3,'verify',locationChange)).status,409);
 assert.equal((await ownReview(5,'verify',locationChange)).json.enabled,true);
 assert.deepEqual((await req(own)).json.rows.map(r=>r.id),[ownId]);
 sql(`update public.sessions set force_cancel=true where id='${ownId}';`);
 assert.deepEqual((await req(own)).json.rows,[]);
 assert.match(sql("select count(*) from public.sessions where id='"+ownId+"' and private_note='PRIVATE OWN NOTE'"),/^\s*1\s*$/m);
 // Remove only the disposable fixture; the separate RPC test starts with an empty page.
 sql("delete from public.sessions where id='"+ownId+"'");
 for(const name of ['friendly_own_location_read','friendly_own_location_review','friendly_own_location_page'])
  assert.ok(seen.includes('/rest/v1/rpc/'+name),name);


 // Short-link OG now exercises the bundled Worker against actual PostgREST,
 // not a mocked dbGet. The image URL is synthetic; no remote image fetch.
 sql(`insert into public.sessions(id,tenant_id,name,venue,status,force_cancel,dates_json,private_note,description,cover_url)
 values('SES_OG_FIXTURE','tuibile','隔離分享 & 活動','豐樂公園','報名中',false,'[{"date":"2027-01-16"}]','PRIVATE OG NOTE','<b>公開介紹</b>','https://example.invalid/og-cover.png');
 insert into public.short_links(tenant_id,code,session_id,clicks) values ('tuibile','ogci01','SES_OG_FIXTURE',0),('other','ogci02','SES_OG_FIXTURE',0);`);
 const ogRequest=(code='ogci01',method='GET')=>worker.fetch(new Request(origin+'/s/'+code+'?token=fixture-private',{method,headers:{'User-Agent':'facebookexternalhit/1.1'}}),env,{waitUntil:()=>{}});
 const ogStart=performance.now(),ogSeen=seen.length;
 const ogResponse=await ogRequest();
 assert.equal(ogResponse.status,200);
 assert.match(ogResponse.headers.get('cache-control'),/no-store/);
 assert.equal(ogResponse.headers.get('vary'),'User-Agent');
 const ogHtml=await ogResponse.text();
 assert.match(ogHtml,/property="og:title" content="隔離分享 &amp; 活動"/);
 assert.ok(ogHtml.includes('property="og:url" content="'+origin+'/s/ogci01"'));
 assert.ok(ogHtml.includes('property="og:image" content="https://example.invalid/og-cover.png"'));
 assert.doesNotMatch(ogHtml,/PRIVATE OG NOTE|fixture-private|<b>/);
 assert.deepEqual(seen.slice(ogSeen),['/rest/v1/short_links','/rest/v1/sessions']);
 acceptanceMetrics.og={elapsedMs:Math.round(performance.now()-ogStart),bytes:Buffer.byteLength(ogHtml),dbRequests:seen.length-ogSeen};
 console.log('2BL isolated OG sample '+JSON.stringify(acceptanceMetrics.og));
 // Test the current frontend direct-share URL against real PostgREST.
 const directUrl=mapBrowser?await mapBrowser.copySessionShareUrl('SES_OG_FIXTURE'):origin+'/s/session/SES_OG_FIXTURE';
 assert.equal(directUrl,origin+'/s/session/SES_OG_FIXTURE');
 if(mapBrowser)console.log('2BL isolated mobile frontend clipboard -> real Worker OG');
 const directStart=seen.length;
 const directOg=await worker.fetch(new Request(directUrl+'?token=fixture-private',{headers:{'User-Agent':'facebookexternalhit/1.1'}}),env,{waitUntil:()=>{}});
 assert.equal(directOg.status,200);
 const directHtml=await directOg.text();
 assert.ok(directHtml.includes('property="og:url" content="'+directUrl+'"'));
 assert.ok(directHtml.includes('property="og:image" content="https://example.invalid/og-cover.png"'));
 assert.doesNotMatch(directHtml,/PRIVATE OG NOTE|fixture-private/);
 assert.deepEqual(seen.slice(directStart),['/rest/v1/sessions']);
 const directHuman=await worker.fetch(new Request(directUrl+'?token=fixture-private'),env,{waitUntil:()=>{}});
 assert.equal(directHuman.status,302);assert.equal(directHuman.headers.get('location'),origin+'/?tenant=tuibile&page=session&ses=SES_OG_FIXTURE');
 assert.equal(seen.length,directStart+1);
 if(mapBrowser)await mapBrowser.verifySharedSessionTenant(directUrl,'SES_OG_FIXTURE',{expectedName:'隔離分享 & 活動'});
 const directHead=await worker.fetch(new Request(directUrl,{method:'HEAD',headers:{'User-Agent':'Facebot'}}),env,{waitUntil:()=>{}});
 assert.equal(directHead.status,200);assert.equal(await directHead.text(),'');
 const ogHead=await ogRequest('ogci01','HEAD');
 assert.equal(ogHead.status,200);assert.equal(await ogHead.text(),'');
 assert.equal((await ogRequest('ogci02')).status,404);
 assert.equal((await ogRequest('missing')).status,404);
 sql("update public.sessions set force_cancel=true where id='SES_OG_FIXTURE'");
 assert.equal((await ogRequest()).status,404);
 const revokedDirect=await worker.fetch(new Request(directUrl,{headers:{'User-Agent':'Facebot'}}),env,{waitUntil:()=>{}});
 assert.equal(revokedDirect.status,404);assert.doesNotMatch(await revokedDirect.text(),/隔離分享/);
 assert.match(sql("select sum(clicks) from public.short_links"),/^\s*0\s*$/m);
 sql("delete from public.short_links; delete from public.sessions where id='SES_OG_FIXTURE'");

 // Reconciliation reads the actual pre-existing scheduler tables via PostgREST.
 // These are synthetic historical records, never queued for publishing.
 sql(`insert into public.tenants values ('isolated-other');
 insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by)
 values ('RECON_CAM','tuibile','manual','Fixture campaign','5','fixture'),('OTHER_CAM','isolated-other','manual','Other campaign','5','fixture');
 insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,threads_text,image_prompt,status,platforms,revision,scheduled_at)
 values ('RECON_POST','tuibile','RECON_CAM',1,'fixture','PRIVATE POST TEXT','fixture','fixture','fixture','failed','["facebook","instagram","threads"]',2,now()),
 ('OTHER_POST','isolated-other','OTHER_CAM',1,'fixture','OTHER TENANT POST','fixture','fixture','fixture','failed','["facebook"]',1,now()),
 ('RECON_PUBLISHED','tuibile','RECON_CAM',2,'fixture','fixture','fixture','fixture','fixture','published','["facebook"]',1,now());
 insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status,attempt_count,remote_id,error_message,completed_at)
 values ('RA1','tuibile','RECON_POST','facebook','recon-1','unknown',1,null,'PRIVATE PROVIDER ERROR',now()),
 ('RA2','tuibile','RECON_POST','instagram','recon-2','published',1,'IG_123',null,now()),
 ('RA3','tuibile','RECON_PUBLISHED','facebook','recon-3','published',1,'FB_123',null,now()),
 ('RA4','isolated-other','OTHER_POST','facebook','recon-4','published',1,'OTHER_REMOTE',null,now());`);
 const reconcilePath='/friendly-alliance/social-reconcile';
 const superEmail='platform@example.invalid';
 const superToken=jwt({email:superEmail,tenant_id:'platform',role:'platform_super_admin',expires_at:Date.now()+(interactive?7200000:600000)},adminSecret);
 const recInput={tenant:'tuibile',email:superEmail,token:superToken,postId:'RECON_POST'};
 const snapshot=()=>sql("select (select jsonb_agg(to_jsonb(p) order by id) from public.social_posts p), (select jsonb_agg(to_jsonb(a) order by id) from public.social_publish_attempts a), (select count(*) from public.audit_logs);");
 const beforeSocial=snapshot();
 const seenSocial=()=>seen.filter(p=>p==='/rest/v1/social_posts'||p==='/rest/v1/social_publish_attempts').length;
 const initialSocialReads=seenSocial();
 assert.equal((await req(reconcilePath,{...recInput,email:auth.email,token:auth.token})).status,403);
 assert.equal((await req(reconcilePath,{...recInput,token:'invalid'})).status,403);
 assert.equal((await req(reconcilePath,{...recInput,tenant:'isolated-other'})).status,400);
 assert.equal(seenSocial(),initialSocialReads);
 const reconciliation=await req(reconcilePath,recInput);
 assert.equal(reconciliation.status,200,JSON.stringify(reconciliation.json));
 assert.deepEqual(reconciliation.json.rows.map(a=>[a.platform,a.status,a.remoteId]),[
  ['facebook','unknown',null],['instagram','published','IG_123'],['threads','not_recorded',null]]);
 assert.equal(reconciliation.json.requiresManualCheck,true);
 assert.equal(reconciliation.json.revision,2);
 assert.doesNotMatch(JSON.stringify(reconciliation.json),/PRIVATE|OTHER|error_message|token/i);
 const confirmed=await req(reconcilePath,{...recInput,postId:'RECON_PUBLISHED'});
 assert.equal(confirmed.status,200);assert.equal(confirmed.json.requiresManualCheck,false);
 assert.equal((await req(reconcilePath,{...recInput,postId:'OTHER_POST'})).status,404);
 for(const role of ['anon','authenticated']){
  for(const table of ['social_posts','social_publish_attempts']){
   const response=await realFetch(local+'/'+table+'?select=id',{headers:{Authorization:'Bearer '+roleToken(role)},signal:AbortSignal.timeout(5000)});
   assert.ok([401,403,404].includes(response.status),'private social table '+table+' accessible: '+response.status);
  }
 }
 // The endpoint is observational: no post, attempt or audit rows are changed.
 assert.equal(snapshot(),beforeSocial);
 // Private upload: real SQL registration, synthetic immutable storage transport.
 const uploadStore=randomUUID(),uploadName='隔離驗收照片上傳店家';
 sql(`insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,slug,status,public_consent,review_revision)
 values('${uploadStore}','tuibile','manual','${uploadName}','臺中市','Upload fixture address','upload-photo-fixture','paused',true,0);
 insert into friendly_alliance.offers(store_id,kind) values('${uploadStore}','rental');`);
 const uploadInput={storeId:uploadStore,revision:0,base64:coverBytes.toString('base64'),note:'Synthetic upload consent pending',confirmed:true};
 const writesBefore=storageWrites;
 assert.equal((await manage('uploadFriendlyStorePhoto',uploadInput)).status,503);
 env.FRIENDLY_PHOTO_UPLOAD_ENABLED='true';
 assert.equal((await manage('uploadFriendlyStorePhoto',uploadInput,'invalid.token.signature')).status,403);
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,revision:1})).status,409);
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,base64:'invalid'})).status,400);
 // Both public recruitment and private admin upload must reject the same
 // bounded structural violations before journaling or touching Storage.
 const uploadJournalBefore=sql("select count(*) from friendly_alliance.photo_upload_attempts where store_id='"+uploadStore+"';");
 for(const bytes of [giant,truncated,animation,trailing,missingIcc,malformedIcc,duplicateIcc,unexpectedIcc]){
  const rejected=await manage('uploadFriendlyStorePhoto',{...uploadInput,base64:bytes.toString('base64')});
  assert.equal(rejected.status,400,JSON.stringify(rejected.json));
 }
 assert.equal(sql("select count(*) from friendly_alliance.photo_upload_attempts where store_id='"+uploadStore+"';"),uploadJournalBefore);
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:uploadStore})).json.store.revision,0);
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:uploadStore})).json.store.photos.length,0);
 assert.equal(storageWrites,writesBefore);
 const privateRpc={p_tenant:'tuibile',p_actor:'12345678-1234-4234-8234-123456789abc',p_store:uploadStore,p_expected_revision:0,p_photo:randomUUID(),p_note:'fixture'};
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_register_private_photo',privateRpc,role)).status));
 if(mapBrowser)await mapBrowser.uploadPrivatePhoto({auth,storeId:uploadStore,bytes:coverBytes});
 else {
  const added=await manage('uploadFriendlyStorePhoto',uploadInput);assert.equal(added.status,200,JSON.stringify(added.json));
 }
 assert.equal(storageWrites,writesBefore+1);
 const privateDetail=await manage('readFriendlyStoreAdmin',{storeId:uploadStore});
 assert.equal(privateDetail.json.store.revision,1);assert.equal(privateDetail.json.store.photos.length,1);
 const uploadedId=privateDetail.json.store.photos[0].id;
 assert.equal(privateDetail.json.store.photos[0].consent,false);
 assert.equal((await manage('uploadFriendlyStorePhoto',uploadInput)).status,409);
 assert.equal(storageWrites,writesBefore+1);
 const uploadedPreview=await manage('previewFriendlyStorePhoto',{storeId:uploadStore,photoId:uploadedId,revision:1});
 assert.equal(uploadedPreview.status,200);assert.ok(uploadedPreview.json.base64);
 assert.equal((await worker.fetch(new Request(base+'/friendly-alliance/photo/'+uploadedId),env,{waitUntil:()=>{}})).status,404);
 assert.match(sql("select count(*) from friendly_alliance.review_log where store_id='"+uploadStore+"' and action='photo_upload'"),/\b1\b/);
 // Compensation must not touch a registered object, including a committed RPC with lost response.
 const uploadCount=uploadedPhotos.size,deletedBefore=storageDeletes;
 uploadFault='read-fails';
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,revision:1})).status,503);
 assert.equal(uploadedPhotos.size,uploadCount);assert.equal(storageDeletes,deletedBefore+1);
 uploadFault='stale-rpc';
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,revision:1})).status,409);
 assert.equal(uploadedPhotos.size,uploadCount);assert.equal(storageDeletes,deletedBefore+2);
 uploadFault='lost-rpc-response';
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,revision:2})).status,503);
 uploadFault='none';
 const recoveredPhotoDetail=await manage('readFriendlyStoreAdmin',{storeId:uploadStore});
 assert.equal(recoveredPhotoDetail.json.store.revision,3);assert.equal(recoveredPhotoDetail.json.store.photos.length,2);
 assert.equal(uploadedPhotos.size,uploadCount+1);assert.equal(storageDeletes,deletedBefore+2);
 for(const p of recoveredPhotoDetail.json.store.photos){
  assert.equal(p.consent,false);
  assert.equal((await manage('previewFriendlyStorePhoto',{storeId:uploadStore,photoId:p.id,revision:3})).status,200);
 }
 uploadFault='delete-fails';
 assert.equal((await manage('uploadFriendlyStorePhoto',{...uploadInput,revision:3})).status,503);
 uploadFault='none';
 assert.equal(uploadedPhotos.size,uploadCount+2);assert.equal(storageDeletes,deletedBefore+2);
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:uploadStore})).json.store.photos.length,2);
 // Durable journal records before object I/O and resolves successful SQL atomically.
 const journal=await manage('readFriendlyPhotoUploadAttempts',{storeId:uploadStore});
 assert.equal(journal.status,200,JSON.stringify(journal.json));
 assert.equal(journal.json.pending,1);
 assert.equal(journal.json.rows.filter(x=>x.state==='registered').length,2);
 assert.equal(journal.json.rows.filter(x=>x.state==='removed').length,2);
 assert.equal(journal.json.rows.filter(x=>x.state==='pending').length,1);
 assert.doesNotMatch(JSON.stringify(journal.json),/object_path|actor_id|tuibile\//);
 assert.equal((await manage('readFriendlyPhotoUploadAttempts',{storeId:uploadStore},'invalid.token.signature')).status,403);
 assert.equal((await manage('readFriendlyPhotoUploadAttempts',{storeId:uploadStore,photoId:uploadedId})).status,400);
 for(const role of ['anon','authenticated']){
  assert.ok([401,403,404].includes((await direct('/rpc/friendly_photo_upload_attempts',{p_tenant:'tuibile',p_store:uploadStore},role)).status));
  assert.ok([401,403,404].includes((await direct('/rpc/friendly_begin_photo_upload',{p_tenant:'tuibile',p_store:uploadStore,p_actor:privateRpc.p_actor,p_expected_revision:3,p_photo:randomUUID()},role)).status));
  assert.ok([401,403,404].includes((await direct('/rpc/friendly_mark_photo_upload_removed',{p_tenant:'tuibile',p_store:uploadStore,p_photo:uploadedId},role)).status));
 }
 // Cross-store journal: unresolved attempts on a removed/missing store remain visible.
 const orphanStore=randomUUID(),orphanPhoto=randomUUID();
 sql(`insert into friendly_alliance.photo_upload_attempts(photo_id,store_id,actor_id,tenant_id,expected_revision)
 values('${orphanPhoto}','${orphanStore}','${privateRpc.p_actor}','tuibile',0);`);
 const overview=await manage('readFriendlyPhotoUploadOverview',{});
 assert.equal(overview.status,200,JSON.stringify(overview.json));
 assert.equal(overview.json.rows.find(x=>x.storeId===uploadStore)?.pending,1);
 assert.equal(overview.json.rows.find(x=>x.storeId===uploadStore)?.name,uploadName);
 assert.deepEqual(overview.json.rows.find(x=>x.storeId===orphanStore)?.storeStatus,null);
 assert.equal(overview.json.rows.find(x=>x.storeId===orphanStore)?.name,null);
 assert.doesNotMatch(JSON.stringify(overview.json),/object_path|actor_id|photoId|tuibile\//);
 const firstPage=await manage('readFriendlyPhotoUploadOverview',{limit:1});
 assert.equal(firstPage.status,200);assert.equal(firstPage.json.rows.length,1);
 assert.equal(firstPage.json.nextCursor,firstPage.json.rows[0].storeId);
 const secondPage=await manage('readFriendlyPhotoUploadOverview',{limit:1,after:firstPage.json.nextCursor});
 assert.equal(secondPage.status,200);assert.equal(secondPage.json.rows.length,1);
 assert.ok(secondPage.json.rows[0].storeId>firstPage.json.rows[0].storeId);
 assert.equal((await manage('readFriendlyPhotoUploadOverview',{after:'bad'})).status,400);
 assert.equal((await manage('readFriendlyPhotoUploadOverview',{limit:51})).status,400);
 assert.equal((await manage('readFriendlyPhotoUploadOverview',{storeId:uploadStore})).status,400);
 assert.equal((await manage('readFriendlyPhotoUploadOverview',{},'invalid.token.signature')).status,403);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_photo_upload_overview',{p_tenant:'tuibile',p_after:null,p_limit:2},role)).status));
 const pendingId=journal.json.rows.find(x=>x.state==='pending').photoId;
 const orphanJournal=await manage('readFriendlyPhotoUploadAttempts',{storeId:orphanStore});
 assert.equal(orphanJournal.status,200);assert.equal(orphanJournal.json.rows[0].photoId,orphanPhoto);
 missingJournalPath='/storage/v1/object/authenticated/friendly-alliance-photos/tuibile/'+orphanStore+'/'+orphanPhoto+'.webp';
 const observe=(storeId,photoId,token)=>manage('inspectFriendlyPhotoUpload',{storeId,photoId},token);
 const snapshotJournal=()=>sql("select jsonb_agg(to_jsonb(a) order by photo_id) from friendly_alliance.photo_upload_attempts a");
 const beforeObservation=snapshotJournal(),beforeDeletes=storageDeletes,beforeWrites=storageWrites;
 const observed=await observe(uploadStore,pendingId);
 assert.equal(observed.status,200,JSON.stringify(observed.json));
 assert.deepEqual(observed.json,{ok:true,status:200,photoId:pendingId,state:'pending',storeExists:true,linked:false,storage:'readable'});
 const orphanObserved=await observe(orphanStore,orphanPhoto);
 assert.equal(orphanObserved.status,200,JSON.stringify(orphanObserved.json));
 assert.deepEqual(orphanObserved.json,{ok:true,status:200,photoId:orphanPhoto,state:'pending',storeExists:false,linked:false,storage:'unconfirmed'});
 const registeredObserved=await observe(uploadStore,uploadedId);
 assert.equal(registeredObserved.status,200);assert.equal(registeredObserved.json.linked,true);
 assert.equal((await observe(uploadStore,orphanPhoto)).status,404);
 assert.equal((await observe(uploadStore,pendingId,'invalid.token.signature')).status,403);
 assert.equal((await manage('inspectFriendlyPhotoUpload',{storeId:uploadStore,photoId:pendingId,path:'arbitrary'})).status,400);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_inspect_photo_upload',{p_tenant:'tuibile',p_store:uploadStore,p_photo:pendingId},role)).status));
 uploadFault='read-fails';
 assert.equal((await observe(uploadStore,pendingId)).json.storage,'unconfirmed');
 uploadFault='none';
 if(mapBrowser)await mapBrowser.reviewPhotoJournalOverview({auth,name:uploadName});
 assert.equal(snapshotJournal(),beforeObservation);assert.equal(storageDeletes,beforeDeletes);assert.equal(storageWrites,beforeWrites);
 console.log('Read-only journal observation: private object, missing orphan, registered link, role denial and no mutation verified.');
 // A pending record alone (even with a readable object) never authorizes cleanup.
 const retryInput={storeId:uploadStore,photoId:pendingId,note:'Synthetic compensation retry',confirmed:true};
 assert.equal((await manage('retryFriendlyPhotoCleanup',retryInput)).status,503);
 env.FRIENDLY_PHOTO_CLEANUP_ENABLED='true';
 assert.equal((await manage('retryFriendlyPhotoCleanup',retryInput,'invalid.token.signature')).status,403);
 assert.equal((await manage('retryFriendlyPhotoCleanup',{...retryInput,confirmed:false})).status,400);
 assert.equal((await manage('retryFriendlyPhotoCleanup',{...retryInput,photoId:uploadedId})).status,409);
 assert.equal((await manage('retryFriendlyPhotoCleanup',{...retryInput,storeId:orphanStore,photoId:orphanPhoto})).status,409);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_prepare_photo_upload_cleanup',{p_tenant:'tuibile',p_store:uploadStore,p_photo:pendingId,p_actor:privateRpc.p_actor,p_note:'fixture',p_retry:true},role)).status));
 assert.equal((await observe(uploadStore,pendingId)).json.cleanupReady,true);
 assert.equal((await observe(orphanStore,orphanPhoto)).json.cleanupReady,undefined);
 assert.equal((await observe(uploadStore,uploadedId)).json.cleanupReady,undefined);
 const fencedActors=sql("select actor_id from friendly_alliance.photo_upload_attempts where photo_id='"+pendingId+"'").match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/g)??[];
 assert.equal(fencedActors.length,1,'expected exactly one fenced actor');
 const fencedActor=fencedActors[0];
 const blockedRegistration=await direct('/rpc/friendly_register_private_photo',{p_tenant:'tuibile',p_actor:fencedActor,p_store:uploadStore,p_expected_revision:3,p_photo:pendingId,p_note:'must not register fenced upload'},'service_role');
 assert.equal(blockedRegistration.status,400);
 uploadFault='delete-fails';
 assert.equal((await manage('retryFriendlyPhotoCleanup',retryInput)).status,503);
 uploadFault='none';
 assert.equal((await observe(uploadStore,pendingId)).json.cleanupReady,true);
 assert.equal(storageDeletes,beforeDeletes);
 if(mapBrowser)await mapBrowser.reviewPhotoJournalOverview({auth,name:uploadName,cleanup:true});
 else assert.equal((await manage('retryFriendlyPhotoCleanup',retryInput)).status,200);
 assert.equal(storageDeletes,beforeDeletes+1);
 assert.equal((await observe(uploadStore,pendingId)).json.state,'removed');
 assert.equal((await observe(uploadStore,pendingId)).json.cleanupReady,undefined);
 assert.equal((await manage('retryFriendlyPhotoCleanup',retryInput)).status,409);
 assert.equal((await manage('previewFriendlyStorePhoto',{storeId:uploadStore,photoId:uploadedId,revision:3})).status,200);
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:uploadStore})).json.store.photos.length,2);
 env.FRIENDLY_PHOTO_CLEANUP_ENABLED='false';
 console.log('Fenced photo cleanup retry: owner, feature flag, registration denial and exact-object removal verified.');
 // Verify all pending attempts are reachable, including a missing store.
 const extraIds=Array.from({length:54},()=>randomUUID());
 sql("insert into friendly_alliance.photo_upload_attempts(photo_id,store_id,actor_id,tenant_id,expected_revision) values "+
  extraIds.map(id=>"('"+id+"','"+orphanStore+"','"+privateRpc.p_actor+"','tuibile',0)").join(','));
 const expectedPending=[orphanPhoto,...extraIds].sort();
 const page1=await manage('readFriendlyPhotoUploadAttempts',{storeId:orphanStore,pendingAfter:null});
 assert.equal(page1.status,200,JSON.stringify(page1.json));assert.equal(page1.json.pending,55);
 assert.deepEqual(page1.json.rows.map(x=>x.photoId),expectedPending.slice(0,50));
 assert.equal(page1.json.nextCursor,expectedPending[49]);
 const page2=await manage('readFriendlyPhotoUploadAttempts',{storeId:orphanStore,pendingAfter:page1.json.nextCursor});
 assert.equal(page2.status,200);assert.deepEqual(page2.json.rows.map(x=>x.photoId),expectedPending.slice(50));
 assert.equal(page2.json.nextCursor,null);
 assert.doesNotMatch(JSON.stringify([page1.json,page2.json]),/object_path|actor_id|tuibile\//);
 assert.equal((await manage('readFriendlyPhotoUploadAttempts',{storeId:orphanStore,pendingAfter:'invalid'})).status,400);
 assert.equal((await manage('readFriendlyPhotoUploadAttempts',{storeId:orphanStore,pendingAfter:null},'invalid.token.signature')).status,403);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_pending_photo_upload_page',{p_tenant:'tuibile',p_store:orphanStore,p_after:null},role)).status));
 const pendingSnapshot=snapshotJournal();
 if(mapBrowser)await mapBrowser.reviewLargePhotoJournal({auth,firstId:expectedPending[0],lastId:expectedPending[54]});
 assert.equal(snapshotJournal(),pendingSnapshot);
 sql("delete from friendly_alliance.photo_upload_attempts where store_id='"+orphanStore+"'");
 if(mapBrowser){
  await mapBrowser.uploadedPhotoPublication({auth,storeId:uploadStore,name:uploadName,photoId:uploadedId,slug:'upload-photo-fixture'});
  assert.equal((await worker.fetch(new Request(base+'/friendly-alliance/photo/'+uploadedId),env,{waitUntil:()=>{}})).status,404);
 }
 // Direct attachment selection reuses the existing private upload.
 if(mapBrowser){
  const transferReceipt=randomUUID(),transferApp={...application.application,name:'Attachment transfer fixture',address:'Attachment transfer fixture address'};
  const transferBase64=coverBytes.toString('base64');
  assert.deepEqual(await (await direct('/rpc/friendly_submit_store_application_photo',{p_tenant:'tuibile',p_request_id:transferReceipt,p_application:transferApp,p_photo_base64:transferBase64},'service_role')).json(),{accepted:true});
  const matches=sql("select store_id from friendly_alliance.application_photo_receipts where request_id='"+transferReceipt+"'").match(/^\s*[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\s*$/gm)??[];
  assert.equal(matches.length,1);const transferStore=matches[0].trim();
  const beforeTransfer=storageWrites;
  await mapBrowser.reviewApplicationPhoto({auth,storeId:transferStore,base64:transferBase64,transfer:true});
  assert.equal(storageWrites,beforeTransfer+1);
  const detail=await manage('readFriendlyStoreAdmin',{storeId:transferStore});
  assert.equal(detail.json.store.revision,1);assert.equal(detail.json.store.photos.length,1);
  assert.equal(detail.json.store.photos[0].consent,false);assert.equal(detail.json.store.status,'pending');
  assert.equal((await manage('readFriendlyApplicationPhoto',{storeId:transferStore,revision:1})).json.base64,transferBase64);
  const transferPhoto=detail.json.store.photos[0].id,transferSlug=detail.json.store.slug;
  assert.equal((await worker.fetch(new Request(base+'/friendly-alliance/photo/'+transferPhoto),env,{waitUntil:()=>{}})).status,404);
  await mapBrowser.uploadedPhotoPublication({auth,storeId:transferStore,name:transferApp.name,photoId:transferPhoto,slug:transferSlug,initialState:'pending',applicationUrl:transferApp.consignment_url});
  assert.equal(storageWrites,beforeTransfer+1,'publication and withdrawal must not write another object');
  assert.equal((await worker.fetch(new Request(base+'/friendly-alliance/photo/'+transferPhoto),env,{waitUntil:()=>{}})).status,404);
  assert.equal((await req(map+'&slug='+encodeURIComponent(transferSlug))).status,404);
  const final=await manage('readFriendlyStoreAdmin',{storeId:transferStore});
  assert.equal(final.json.store.status,'paused');assert.equal(final.json.store.photos.length,1);assert.equal(final.json.store.photos[0].id,transferPhoto);assert.equal(final.json.store.photos[0].consent,false);
  assert.equal((await manage('readFriendlyApplicationPhoto',{storeId:transferStore,revision:final.json.store.revision})).json.base64,transferBase64);
 }
 // Explicit, single-attachment retention on a separate synthetic shop.
 const retentionReceipt=randomUUID(),retentionApp={...application.application,name:'Retention fixture',address:'Retention fixture address'};
 const retentionArgs={p_tenant:'tuibile',p_request_id:retentionReceipt,p_application:retentionApp,p_photo_base64:coverBytes.toString('base64')};
 const sendRetention=()=>direct('/rpc/friendly_submit_store_application_photo',retentionArgs,'service_role');
 assert.deepEqual(await (await sendRetention()).json(),{accepted:true});
 const retentionStoreOutput=sql("select store_id from friendly_alliance.application_photo_receipts where request_id='"+retentionReceipt+"'");
  // psql aligned output includes a 38-hyphen column separator; never treat it as a UUID.
  const retentionStoreMatches=retentionStoreOutput.match(/^\s*[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\s*$/gm)??[];
  assert.equal(retentionStoreMatches.length,1,'expected exactly one receipt store UUID');
  const retentionStore=retentionStoreMatches[0].trim();
 const purgeInput={storeId:retentionStore,revision:0,confirmed:true,note:'isolated retention confirmation'};
 const purge=payload=>manage('purgeFriendlyApplicationPhoto',payload);
 assert.equal((await purge(purgeInput)).status,503);
 env.FRIENDLY_APPLICATION_PHOTO_PURGE_ENABLED='true';
 assert.equal((await purge(purgeInput)).status,409);
 sql("update friendly_alliance.application_photo_receipts set created_at=now()-interval '91 days' where request_id='"+retentionReceipt+"'");
 assert.equal((await purge(purgeInput)).status,409);
 assert.equal((await manage('reviewFriendlyStore',{storeId:retentionStore,revision:0,reviewAction:'status',change:{status:'paused'}})).status,200);
 const readyPurge={...purgeInput,revision:1};
 assert.equal((await purge(purgeInput)).status,409);
 assert.equal((await purge({...readyPurge,confirmed:false})).status,400);
 assert.equal((await manage('purgeFriendlyApplicationPhoto',readyPurge,'invalid.token.signature')).status,403);
 for(const role of ['anon','authenticated'])assert.ok([401,403,404].includes((await direct('/rpc/friendly_purge_application_photo',{p_tenant:'tuibile',p_actor:privateRpc.p_actor,p_store:retentionStore,p_revision:1,p_note:'denied'},role)).status));
 const snapshotRetention=()=>sql("select to_jsonb(s) from friendly_alliance.stores s where id='"+retentionStore+"'");
 const retentionBefore=snapshotRetention(),beforeRetentionStorage=storageDeletes;
 const receiptHash=()=>sql("select encode(photo_hash,'hex') from friendly_alliance.application_photo_receipts where request_id='"+retentionReceipt+"'");
 const hashBefore=receiptHash();
 assert.equal((await manage('readFriendlyApplicationPhoto',{storeId:retentionStore,revision:1})).json.purgeEligible,true);
 if(mapBrowser)await mapBrowser.purgeApplicationPhoto({auth,storeId:retentionStore});
 else assert.deepEqual((await purge(readyPurge)).json,{ok:true,status:200,purged:true});
 const audit=()=>sql("select jsonb_build_array(purged_at,purged_by,purge_note,photo_bytes is null) from friendly_alliance.application_photo_receipts where request_id='"+retentionReceipt+"'");
 const auditBefore=audit();assert.match(auditBefore,/true/);
 assert.deepEqual((await purge({...readyPurge,note:'retry must not overwrite'})).json,{ok:true,status:200,purged:true});
 assert.equal(audit(),auditBefore);assert.equal(receiptHash(),hashBefore);assert.equal(snapshotRetention(),retentionBefore);assert.equal(storageDeletes,beforeRetentionStorage);
 assert.deepEqual(await (await sendRetention()).json(),{accepted:true});
 assert.deepEqual((await manage('readFriendlyApplicationPhoto',{storeId:retentionStore,revision:1})).json,{ok:true,status:200,found:false,purged:true});
 assert.equal(audit(),auditBefore);
 delete env.FRIENDLY_APPLICATION_PHOTO_PURGE_ENABLED;
 console.log('Isolated staged attachment retention: gated, aged paused shop, explicit confirmation, role denial, immutable replay and unchanged store/storage verified.');
 // A real, manually operable local browser using the same verified Worker and DB.
 // CI exercises the launcher without pausing. Interactive writes are disposable;
 // do not compare their state to the automated assertions that follow.
 if(mapBrowser){
  // Fresh social-review fixture, independent of the preflight scheduled post.
  sql(`insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,review_revision)
   values('${reviewStoreId}','tuibile','manual','${reviewStoreName}','臺中市','隔離素材店家地址',24.2,120.7,'review-social-store','active',true,1);
   insert into friendly_alliance.offers(store_id,kind) values ('${reviewStoreId}','rental');
   insert into friendly_alliance.photos(id,store_id,object_path,public_consent) values ('${reviewCoverId}','${reviewStoreId}','tuibile/${reviewStoreId}/${reviewCoverId}.webp',true);`);
  const checkReviewFresh=()=>assert.match(sql("select count(*) from public.social_campaigns where friendly_store_id='"+reviewStoreId+"'"),/\b0\b/);
  checkReviewFresh();
  const events=['甲','乙'].map(suffix=>({...e,name:'隔離驗收市集'+suffix,address:'隔離驗收地址'+suffix,
   application_url:'https://example.invalid/review-'+encodeURIComponent(suffix),comment_url:source,fee:'650',
   evidence:'隔離驗收市集'+suffix+' '+start+' '+end+' 招募 650 元'}));
  env.AI={run:async(_model,input)=>{
   const raw=JSON.parse(input.messages[1].content).source_text;
   return {response:{events:events.filter(x=>x.evidence===raw)}};
  }};
  const ownSession={id:'REVIEW-own-fixture',name:'隔離驗收自家場次',from:offset(1),to:offset(3)};
  sql(`insert into public.sessions(id,tenant_id,name,organizer,venue,region,status,force_cancel,dates_json,private_note)
   values ('${ownSession.id}','tuibile','${ownSession.name}','兔彼樂','隔離驗收場地','台中','報名中',false,'["${ownSession.from}","${ownSession.to}"]','PRIVATE REVIEW OWN NOTE');`);
  const originalOwn=sql("select to_jsonb(s) from public.sessions s where id='REVIEW-own-fixture'");
  const checkOwn=async(enabled)=>{
   const read=await req('/market-intel/own-location-read',{...auth,sessionId:ownSession.id});
   assert.equal(read.status,200,JSON.stringify(read.json));
   assert.equal(read.json.location.enabled,enabled);
   const feed=await req('/market-intel/own-public?kind=custom&from='+ownSession.from+'&to='+ownSession.to);
   assert.equal(feed.status,200);
   assert.equal(feed.json.rows.some(x=>x.id===ownSession.id),enabled);
   assert.equal(sql("select to_jsonb(s) from public.sessions s where id='REVIEW-own-fixture'"),originalOwn,'map-only management must not change original registration row');
  };
  const checkImportFresh=()=>{
   assert.match(sql("select count(*) from friendly_alliance.stores where tenant_id='tuibile' and name in ('隔離驗收匯入甲','隔離驗收匯入乙','隔離驗收缺地址','隔離驗收完整優惠店','隔離驗收優惠錯誤店')") ,/^\s*0\s*$/m);
   assert.match(sql("select count(*) from friendly_alliance.stores where tenant_id='tuibile' and name='Excel 紙品店'") ,/^\s*1\s*$/m);
  };
  try{await mapBrowser.manualReview({auth,platformAuth:{email:superEmail,token:superToken},source,events,ownSession,checkOwn,interactive,reviewStoreName,checkReviewFresh,checkImportFresh,photoSample:coverBytes});}
  finally{delete env.AI;}
  if(interactive)return;
  sql("delete from public.sessions where id='REVIEW-own-fixture'");
 }
 sql("update public.platform_staff set is_active=false where email='platform@example.invalid';");
 const beforeSocialRevoked=seenSocial();
 assert.equal((await req(reconcilePath,recInput)).status,403);
 assert.equal(seenSocial(),beforeSocialRevoked);
 assert.equal(snapshot(),beforeSocial);
 sql("update public.staff set is_active=false; update friendly_alliance.stores set status='paused';");
 const beforeRevoked=seen.filter(p=>p==='/rest/v1/rpc/friendly_store_admin_read'||p==='/rest/v1/rpc/friendly_review_store').length;
 assert.equal((await manage('readFriendlyStoreAdmin',{storeId:shop.id})).status,403);
 assert.equal((await storeReview(3,'public_consent',{consent:true,note:'Must not restore'})).status,403);
 assert.equal(seen.filter(p=>p==='/rest/v1/rpc/friendly_store_admin_read'||p==='/rest/v1/rpc/friendly_review_store').length,beforeRevoked);
 assert.equal((await req('/market-intel/inbox',{...auth,reviewStatus:'active'})).status,403);
 assert.equal((await review(4,'pause')).status,403);
 assert.deepEqual((await req(map)).json.stores,[]);
 const denied=await direct('/rpc/friendly_market_inbox',{p_tenant:'tuibile',p_status:'active',p_after:null,p_limit:10},'authenticated');
 assert.ok([401,403,404].includes(denied.status));
 for(const path of ['staff','rpc/friendly_market_review','rpc/friendly_map_page','rpc/friendly_submit_store_application','rpc/friendly_store_admin_read','rpc/friendly_review_store','rpc/friendly_add_store_rows'])assert.ok(seen.includes('/rest/v1/'+path),path);

 // Recovery rehearsal after the complete headless journey, not a production
 // backup job. Copy only synthetic data, never an external URL or live DB.
 if(useRealStorage&&!interactive){
  const targetDb='alliance_restore_'+randomUUID().replaceAll('-','');
  const targetBucket='review-restore-'+randomUUID();
  const docker=(args,input)=>execFileSync('docker',['exec','-i',dbContainer,...args],
    {input,maxBuffer:64*1024*1024,timeout:120000});
  const query=(database,statement)=>docker(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',database,'-c',statement]).toString().trim();
  const sourceDb='alliance_isolated';
  const snapshot=database=>{
   const tables=JSON.parse(query(database,"select coalesce(json_agg(format('%I.%I',schemaname,tablename) order by schemaname,tablename),'[]') from pg_tables where schemaname not in ('pg_catalog','information_schema') and schemaname not like 'pg_%'"));
   const rows=Object.fromEntries(tables.map(table=>[table,JSON.parse(query(database,
    "select json_build_array(count(*),md5(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text collate \"C\"),''))) from "+table+" t"))]));
   const permissions=JSON.parse(query(database,"select coalesce(json_agg(json_build_array(n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE'),has_function_privilege('authenticated',p.oid,'EXECUTE'),has_function_privilege('service_role',p.oid,'EXECUTE')) order by n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),'[]') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','friendly_alliance')"));
   const policies=JSON.parse(query(database,"select coalesce(json_agg(to_jsonb(p) order by schemaname,tablename,policyname),'[]') from pg_policies p where schemaname not like 'pg_%'"));
   const security=JSON.parse(query(database,"select coalesce(json_agg(json_build_array(n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity,has_table_privilege('anon',c.oid,'SELECT'),has_table_privilege('authenticated',c.oid,'SELECT'),has_table_privilege('service_role',c.oid,'SELECT')) order by n.nspname,c.relname),'[]') from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_%'"));
   return {rows,permissions,policies,security};
  };
  // Quiescent synthetic runner only: create independent recovery fixtures.
  // The earlier compensation test deliberately removed its pending object.
  // Seed a fresh pending object, a pending journal with no object, and an
  // unjournalled object so recovery must preserve all three distinctions.
  const sourceBucket='friendly-alliance-photos';
  const recoveryPendingPhoto=randomUUID();
  const recoveryPendingKey='tuibile/'+uploadStore+'/'+recoveryPendingPhoto+'.webp';
  sql("insert into friendly_alliance.photo_upload_attempts(photo_id,store_id,actor_id,tenant_id,expected_revision) values ('"+recoveryPendingPhoto+"','"+uploadStore+"','"+privateRpc.p_actor+"','tuibile',3)");
  const recoveryPending=await storageFetch('/object/'+sourceBucket+'/'+recoveryPendingKey,{method:'POST',
   headers:{...storageHeaders,'Content-Type':'image/webp','x-upsert':'false'},body:coverBytes});
  assert.ok(recoveryPending.ok,'independent pending recovery fixture: '+recoveryPending.status);await recoveryPending.body?.cancel();
  const unknownKey='tuibile/'+randomUUID()+'/'+randomUUID()+'.webp';
  const unknown=await storageFetch('/object/'+sourceBucket+'/'+unknownKey,{method:'POST',
   headers:{...storageHeaders,'Content-Type':'image/webp','x-upsert':'false'},body:coverBytes});
  assert.ok(unknown.ok);await unknown.body?.cancel();
  sql("insert into friendly_alliance.photo_upload_attempts(photo_id,store_id,actor_id,tenant_id,expected_revision) values ('"+orphanPhoto+"','"+orphanStore+"','"+privateRpc.p_actor+"','tuibile',0)");
  const listPage=(bucket,prefix,offset,headers=storageHeaders)=>storageFetch('/object/list/'+bucket,{
   method:'POST',headers:{...headers,'Content-Type':'application/json'},
   body:JSON.stringify({prefix,limit:2,offset,sortBy:{column:'name',order:'asc'}})});
  // Enumerate real private Storage recursively, with tiny pages to exercise
  // pagination. Unexpected paths or limits fail the rehearsal closed.
  const inventory=async bucket=>{
   assert.ok(bucket===sourceBucket||bucket===targetBucket);
   const paths=new Set(),folders=[''];let requests=0;
   while(folders.length){
    const folder=folders.shift(),depth=folder?folder.split('/').length:0;
    const names=new Set();
    for(let offset=0;;offset+=2){
     assert.ok(++requests<=500,'bounded isolated inventory');
     const response=await listPage(bucket,folder,offset);
     assert.ok(response.ok,'private listing: '+response.status);
     const page=await response.json();assert.ok(Array.isArray(page)&&page.length<=2);
     for(const item of page){
      assert.ok(typeof item.name==='string'&&!names.has(item.name));names.add(item.name);
      const key=folder?folder+'/'+item.name:item.name;
      if(item.id===null){
       assert.ok(depth<2&&(depth===0?item.name==='tuibile':/^[a-f0-9-]{36}$/.test(item.name)));
       folders.push(key);
      }else{
       assert.ok(typeof item.id==='string'&&depth===2);
       assert.match(key,/^tuibile\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/);
       assert.ok(!paths.has(key));paths.add(key);
      }
     }
     if(page.length<2)break;
    }
   }
   assert.ok(requests>3);return paths;
  };
  for(const role of ['anon','authenticated']){
   const result=await listPage(sourceBucket,'',0,{Authorization:'Bearer '+roleToken(role)});
   if(result.ok)assert.deepEqual(await result.json(),[]);
   else{assert.ok([400,401,403,404].includes(result.status));await result.body?.cancel();}
  }
  const sourceInventory=await inventory(sourceBucket);
  const before=snapshot(sourceDb);
  assert.ok(Object.keys(before.rows).length>10);
  // Entire database archive stays in memory; no artifact contains backup data.
  const archive=docker(['pg_dump','-U','postgres','-Fc','-d',sourceDb]);
  assert.ok(archive.length>0);
  docker(['createdb','-U','postgres','-T','template0',targetDb]);
  try{
   docker(['pg_restore','-U','postgres','--exit-on-error','--single-transaction','-d',targetDb],archive);
   const restored=snapshot(targetDb);
   assert.deepEqual(restored,before,'restored rows, RPC privileges and RLS must match');
   const prefix='/storage/v1/object/authenticated/'+sourceBucket+'/';
   const tracked=new Set([...fixturePhotoPaths,...uploadedPhotos.keys()].map(path=>{
    assert.ok(path.startsWith(prefix));return path.slice(prefix.length);
   }));
   assert.ok(!tracked.has(unknownKey)&&!tracked.has(recoveryPendingKey));
   assert.deepEqual(sourceInventory,new Set([...tracked,recoveryPendingKey,unknownKey]),'discover pending and unjournalled actual objects');
   const linked=JSON.parse(query(targetDb,"select coalesce(json_agg(object_path order by object_path),'[]') from friendly_alliance.photos"));
   assert.ok(linked.length>0);
   const linkedSet=new Set(linked);
   const journal=new Map(JSON.parse(query(targetDb,"select coalesce(json_agg(json_build_array(tenant_id||'/'||store_id::text||'/'||photo_id::text||'.webp',state)),'[]') from friendly_alliance.photo_upload_attempts")));
   const pendingPresent=[],pendingMissing=[],untracked=[];
   for(const key of linked)assert.ok(sourceInventory.has(key),'restored photo must have a source Storage object');
   for(const [key,state] of journal){
    if(state==='registered')assert.ok(linkedSet.has(key)&&sourceInventory.has(key));
    if(state==='removed')assert.ok(!linkedSet.has(key)&&!sourceInventory.has(key));
    if(state==='pending'){
     assert.ok(!linkedSet.has(key));
     (sourceInventory.has(key)?pendingPresent:pendingMissing).push(key);
    }
   }
   for(const key of sourceInventory)if(!linkedSet.has(key)&&!journal.has(key))untracked.push(key);
   assert.deepEqual(pendingPresent,[recoveryPendingKey],'preserve the independent pending object');
   assert.deepEqual(pendingMissing,[missingJournalPath.slice(prefix.length)],'distinguish absent pending object');
   const removedKey='tuibile/'+uploadStore+'/'+pendingId+'.webp';
   assert.equal(journal.get(removedKey),'removed','completed compensation must survive database restore');
   assert.ok(!sourceInventory.has(removedKey),'completed compensation must not be restored as an object');
   assert.deepEqual(untracked,[unknownKey]);
   const sourcePaths=new Set([...sourceInventory].map(key=>prefix+key));
   const bucket=await storageFetch('/bucket',{method:'POST',headers:{...storageHeaders,'Content-Type':'application/json'},
    body:JSON.stringify({id:targetBucket,name:targetBucket,public:false,file_size_limit:2000000,allowed_mime_types:['image/webp']})});
   assert.ok(bucket.ok,'isolated restore bucket creation: '+bucket.status);await bucket.body?.cancel();
   for(const path of sourcePaths){
    const key=path.slice(prefix.length);
    assert.match(key,/^tuibile\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/);
    const source=await storageFetch(path.slice('/storage/v1'.length),{headers:storageHeaders});
    assert.ok(source.ok,'source fixture object must be readable');
    const bytes=Buffer.from(await source.arrayBuffer());
    assert.deepEqual(bytes,uploadedPhotos.get(path)??coverBytes);
    const restoredPath='/object/'+targetBucket+'/'+key;
    const created=await storageFetch(restoredPath,{method:'POST',headers:{...storageHeaders,'Content-Type':'image/webp','x-upsert':'false'},body:bytes});
    assert.ok(created.ok,'restore private object: '+created.status);await created.body?.cancel();
    const copy=await storageFetch('/object/authenticated/'+targetBucket+'/'+key,{headers:storageHeaders});
    assert.ok(copy.ok);assert.deepEqual(Buffer.from(await copy.arrayBuffer()),bytes);
    const anonymous=await storageFetch('/object/public/'+targetBucket+'/'+key);
    assert.ok(!anonymous.ok);await anonymous.body?.cancel();
    for(const role of ['anon','authenticated']){
     const denied=await storageFetch('/object/authenticated/'+targetBucket+'/'+key,{headers:{Authorization:'Bearer '+roleToken(role)}});
     assert.ok(!denied.ok);await denied.body?.cancel();
    }
    const unchanged=await storageFetch(path.slice('/storage/v1'.length),{headers:storageHeaders});
    assert.ok(unchanged.ok);assert.deepEqual(Buffer.from(await unchanged.arrayBuffer()),bytes);
   }
   assert.deepEqual(await inventory(targetBucket),sourceInventory,'restore every actual object');
   // Exercise the recovered database AND recovered private object bytes through
   // the actual combined Worker, not the original PostgREST or original bucket.
   // The disposable DB is in the same test-only PostgreSQL cluster; this does
   // not assert cross-host recovery or production backup readiness.
   const hostDocker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:60000}).trim();
   const networks=Object.values(JSON.parse(hostDocker(['inspect','--format','{{json .NetworkSettings.Networks}}',dbContainer])));
   assert.equal(networks.length,1,'one disposable PostgreSQL network required');
   const network=networks[0];
   assert.match(network.NetworkID,/^[a-f0-9]{64}$/);
   assert.match(network.IPAddress,/^(?:\d{1,3}\.){3}\d{1,3}$/);
   let restoreRest;
   const previousFetch=globalThis.fetch;
   try{
    restoreRest=hostDocker(['run','-d','--pull','never','--network',network.NetworkID,'-p','127.0.0.1::3000',
     '-e','PGRST_DB_URI=postgres://authenticator:isolated-test-only@'+network.IPAddress+':5432/'+targetDb,
     '-e','PGRST_DB_SCHEMAS=public','-e','PGRST_DB_ANON_ROLE=anon',
     '-e','PGRST_JWT_SECRET='+dbSecret,'postgrest/postgrest:v12.2.3']);
    assert.match(restoreRest,/^[a-f0-9]{64}$/);
    const bound=hostDocker(['port',restoreRest,'3000/tcp']);
    assert.match(bound,/^127\.0\.0\.1:[1-9]\d{0,4}$/);
    const restoredHttp='http://'+bound;
    let restoreReady=false;
    for(let i=0;i<40;i++){
     try{
      const probe=await realFetch(restoredHttp+'/rpc/friendly_map_page',{method:'POST',
       headers:{'Content-Type':'application/json',Authorization:'Bearer '+dbToken},body:JSON.stringify(mapArgs),signal:AbortSignal.timeout(3000),redirect:'error'});
      if(probe.ok){assert.deepEqual(await probe.json(),[]);restoreReady=true;break;}await probe.body?.cancel();
     }catch{}
     await delay(500);
    }
    assert.ok(restoreReady,'restored PostgREST did not become ready');
    const recoveredKey='tuibile/'+scheduleStore+'/'+coverId+'.webp';
    let recoveredReads=0;
    globalThis.fetch=async(input,init)=>{
     const u=new URL(input),headers=new Headers(init?.headers);
     assert.equal(u.origin,fixtureOrigin);
     assert.equal(headers.get('Authorization'),'Bearer '+dbToken);
     if(u.pathname.startsWith('/rest/v1/')){
      return realFetch(restoredHttp+u.pathname.slice('/rest/v1'.length)+u.search,{...init,signal:AbortSignal.timeout(8000),redirect:'error'});
     }
     // Map the original bucket name in the Worker to the restored private
     // bucket ONLY in this test adapter; never read the source bucket.
     assert.equal(u.pathname,prefix+recoveredKey);
     assert.equal(u.search,'');assert.equal(init.method,'GET');
     recoveredReads++;
     return storageFetch('/object/authenticated/'+targetBucket+'/'+recoveredKey,init);
    };
    const recoveryPhoto=()=>worker.fetch(new Request(coverUrl),{...env,FRIENDLY_PHOTOS_ENABLED:'true'},{waitUntil:()=>{}});
    // Initially all stores were paused and the administrator revoked in the
    // backed-up source. Restore must not resurrect their visibility or access.
    const initialMap=await req(map);
    assert.equal(initialMap.status,200);assert.deepEqual(initialMap.json.stores,[]);
    assert.equal((await manage('readFriendlyStoreAdmin',{storeId:scheduleStore})).status,403);
    assert.equal((await recoveryPhoto()).status,404);assert.equal(recoveredReads,0);
    assert.deepEqual(snapshot(targetDb),before,'restored read-only checks may not modify the recovered database');
    // Explicit synthetic reactivation, ONLY in the restored database.
    query(targetDb,"update public.staff set is_active=true where tenant_id='tuibile' and email='owner@example.invalid'; update friendly_alliance.stores set status='active',public_consent=true,latitude=24,longitude=120 where id='"+scheduleStore+"'; update friendly_alliance.photos set public_consent=true where id='"+coverId+"'");
    const recoveredMap=await req(map);
    assert.equal(recoveredMap.status,200);
    assert.equal(recoveredMap.json.stores.length,1);
    assert.equal(recoveredMap.json.stores[0].id,scheduleStore);
    assert.ok(recoveredMap.json.stores[0].photos.includes(coverUrl));
    assert.doesNotMatch(JSON.stringify(recoveredMap.json),/PRIVATE STORE NOTE|object_path|SYNTHETIC_PRIVATE/);
    assert.equal((await manage('readFriendlyStoreAdmin',{storeId:scheduleStore})).status,200);
    const recoveredPhoto=await recoveryPhoto();
    assert.equal(recoveredPhoto.status,200);
    assert.equal(recoveredPhoto.headers.get('Content-Type'),'image/webp');
    assert.deepEqual(Buffer.from(await recoveredPhoto.arrayBuffer()),coverBytes);
    assert.equal(recoveredReads,1,'the Worker must retrieve the restored private object');
    query(targetDb,"update friendly_alliance.photos set public_consent=false where id='"+coverId+"'; update public.staff set is_active=false where tenant_id='tuibile' and email='owner@example.invalid'");
    assert.equal((await recoveryPhoto()).status,404);assert.equal(recoveredReads,1);
    assert.equal((await manage('readFriendlyStoreAdmin',{storeId:scheduleStore})).status,403);
    query(targetDb,"update friendly_alliance.stores set status='paused' where id='"+scheduleStore+"'");
    const pausedMap=await req(map);
    assert.equal(pausedMap.status,200);assert.deepEqual(pausedMap.json.stores,[]);
    console.log('Recovered Worker via fresh loopback PostgREST and restored private bucket: pause, revoked admin, synthetic reactivation, image bytes and withdrawal verified.');
   }finally{
    globalThis.fetch=previousFetch;
    if(restoreRest)hostDocker(['rm','-fv',restoreRest]);
   }
   assert.deepEqual(await inventory(sourceBucket),sourceInventory,'source inventory unchanged');
   assert.deepEqual(snapshot(sourceDb),before,'recovery rehearsal must not modify source database');
   acceptanceMetrics.storageInventory={linked:linked.length,pendingPresent:pendingPresent.length,pendingMissing:pendingMissing.length,unjournalled:untracked.length,restored:sourceInventory.size,deletions:0};
   console.log('Isolated Storage inventory reconciliation: '+JSON.stringify(acceptanceMetrics.storageInventory));
   acceptanceMetrics.recovery={tables:Object.keys(before.rows).length,rpcPermissions:before.permissions.length,policies:before.policies.length,linkedPhotos:linked.length,privateObjects:sourcePaths.size,archiveBytes:archive.length};
   console.log('Isolated recovery rehearsal: '+JSON.stringify(acceptanceMetrics.recovery));
   // Both buckets are inside the runner's disposable Storage container.
   // No automated cleanup of production objects, no exported archive.
  }finally{
   docker(['dropdb','-U','postgres',targetDb]);
  }
 }
 const evidenceDir=process.env.POSTGREST_MOBILE_EVIDENCE_DIR;
 if(evidenceDir){
  assert.ok(!interactive&&useRealStorage&&mapBrowser,'evidence requires complete disposable browser and storage journey');
  const feature=process.env.GITHUB_SHA;
  assert.match(feature??'',/^[0-9a-f]{40}$/);
  assert.equal(acceptanceMetrics.ownDatePrefilter?.samples.length,3);
  assert.equal(acceptanceMetrics.scaledMap?.samples.length,5);
  for(const name of ['stores','externalEvents','ownEvents'])assert.equal(acceptanceMetrics.api[name]?.length,3);
  assert.equal(acceptanceMetrics.og?.dbRequests,2);
  assert.ok(acceptanceMetrics.recovery?.tables>0);
  assert.ok(acceptanceMetrics.storageInventory?.restored>0);
  assert.equal(acceptanceMetrics.storageInventory.deletions,0);
  await writeFile(join(evidenceDir,'isolated-metrics.json'),JSON.stringify({
   schema:1,feature,deployable:false,scope:'disposable-synthetic-data-only',
   limits:['Not physical phone or production latency','Login, AI, map tiles and social accounts are test doubles','No real Facebook sharing, payment or production backup policy acceptance'],
   ...acceptanceMetrics
  },null,2)+'\n',{flag:'wx',mode:0o600});
 }

});
