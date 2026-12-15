import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {buildSharedWorker} from './build-shared-worker.mjs';
const mainSource=await readFile(new URL('../reviewed-main/worker.js',import.meta.url),'utf8');
const candidateSource=await readFile(new URL('../worker.js',import.meta.url),'utf8');
const combined=await buildSharedWorker({mainSource,candidateSource});
test('combined exact Worker builds, parses, refuses altered baseline',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'2bl-shared-worker-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'worker.mjs');await writeFile(file,combined);
 execFileSync(process.execPath,['--check',file]);
 for(const marker of ['SHARED_ALLIANCE_HTTP_CANDIDATE_V1','SESSION_SHARE_OG_CANDIDATE_V1','__friendlySocialPublishCandidate.publish'])assert.ok(combined.includes(marker));
 await assert.rejects(buildSharedWorker({mainSource:mainSource+'\n',candidateSource}),/baseline/);
 await assert.rejects(buildSharedWorker({mainSource,candidateSource:candidateSource+'\n'}),/baseline/);
});
test('combined HTTP uses single database, preserves legacy short links, rejects wrong origin and fails closed',async t=>{
 // Preserve the pinned main Worker's relative lib imports; never overwrite it.
 const file=new URL('../reviewed-main/.shared-http-'+randomUUID()+'.mjs',import.meta.url);
 await writeFile(file,combined,{flag:'wx',mode:0o600});t.after(()=>unlink(file));
 const {default:worker}=await import(file.href);
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for(const p of ['schema.candidate.sql','public-map-rpc.candidate.sql','market-intel/inbox.candidate.sql','market-intel/review.candidate.sql'])await db.exec(await readFile(new URL(p,import.meta.url),'utf8'));
 await db.exec("insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent) values('11111111-1111-4111-8111-111111111111','tuibile','manual','Test Store','台中市','Test Address',24,120,'test-store','active',true)");
 const calls=[],old=globalThis.fetch;
 const env={SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',AUTH_SECRET:'isolated-auth-secret',JWT_SECRET:'isolated-jwt-secret'};
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,env.SUPABASE_URL);
  assert.equal(init.headers.Authorization,'Bearer synthetic');
  calls.push(u.pathname);
  if(u.pathname==='/rest/v1/short_links')return Response.json([{tenant_id:'tuibile',session_id:'SES_test'}]);
  if(u.pathname==='/rest/v1/sessions')return Response.json([{id:'SES_test',tenant_id:'tuibile',name:'Legacy session',status:'報名中',force_cancel:false}]);
  if(u.pathname==='/rest/v1/tenants')return Response.json([{id:'tuibile',site_url:'https://tenant.example.invalid'}]);
  if(u.pathname==='/rest/v1/rpc/short_link_hit')return Response.json([{tenant_id:'tuibile',session_id:'SES_test'}]);
  const name=u.pathname.split('/').at(-1);
  assert.ok(['friendly_map_page','friendly_market_public'].includes(name),'Unexpected RPC '+name);
  const args=Object.values(JSON.parse(init.body));
  return Response.json((await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') v',args)).rows[0].v);
 };
 t.after(()=>{globalThis.fetch=old;});
 const base='https://2bl-v7.ndiangrace.workers.dev',origin='https://2b-love.com';
 const req=(path,options={},host=base)=>worker.fetch(new Request(host+path,options),env,{waitUntil:()=>{}});
 const map='/?action=getFriendlyMap&tenant=tuibile';
 const market='/market-intel/public?kind=custom&from=2027-01-01&to=2027-01-31';
 const r=await req(map);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal((await r.json()).stores[0].name,'Test Store');
 assert.deepEqual((await (await req(market)).json()).rows,[]);
 await db.exec("update friendly_alliance.stores set status='paused'");
 assert.deepEqual((await (await req(map)).json()).stores,[]);
 const count=calls.length;
 assert.equal((await req(map+'&action=getFriendlyMap')).status,400);
 assert.equal((await req(map,{method:'POST'})).status,405);
 assert.equal((await req(map.replace('tuibile','other'))).status,404);
 assert.equal((await req(map,{},origin)).status,404);
 assert.equal((await req('/friendly-alliance/admin?tenant=tuibile',{method:'POST',headers:{Origin:'https://evil.invalid'}})).status,403);
 assert.equal((await req('/friendly-shops/apply-config?tenant=tuibile',{headers:{Origin:origin}})).status,200);
 assert.deepEqual(await (await req('/friendly-shops/apply-config?tenant=tuibile',{headers:{Origin:origin}})).json(),{ready:false});
 assert.equal((await req('/friendly-shops/apply?tenant=tuibile',{method:'POST',headers:{Origin:origin}})).status,503);
 assert.equal((await req('/friendly-shops/apply?tenant=tuibile',{method:'POST'},origin)).status,404);
 assert.equal((await req('/friendly-alliance/photo/11111111-1111-4111-8111-111111111111')).status,404);
 assert.equal((await req('/market-intel/preview',{method:'POST',headers:{Origin:'https://evil.invalid'}})).status,403);
 assert.equal((await req('/friendly-alliance/social-reconcile',{method:'POST',headers:{Origin:'https://evil.invalid'}})).status,403);
 assert.equal((await req('/friendly-alliance/social-reconcile',{headers:{Origin:origin}})).status,405);
 assert.equal((await req('/friendly-alliance/social-reconcile',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST'}})).status,204);
 assert.equal((await req(market,{},origin)).status,404);
 assert.equal((await req(map,{method:'OPTIONS',headers:{'Access-Control-Request-Method':'GET'}})).status,204);
 assert.equal(calls.length,count);
 const crawler=await req('/s/test123',{headers:{'User-Agent':'facebookexternalhit/1.1'}},origin);
 assert.equal(crawler.status,200);assert.match(await crawler.text(),/Legacy session/);
 const human=await req('/s/test123',{headers:{'User-Agent':'Mozilla/5.0'}},origin);
 assert.equal(human.status,302);assert.equal(human.headers.get('location'),'https://tenant.example.invalid/?page=session&ses=SES_test');
 assert.deepEqual(calls.slice(count),['/rest/v1/short_links','/rest/v1/sessions','/rest/v1/rpc/short_link_hit','/rest/v1/tenants']);
});

test('combined Worker market AI preview uses actual helper, rejects revoked owner between chunks and never stages',async t=>{
 const file=new URL('../reviewed-main/.shared-ai-'+randomUUID()+'.mjs',import.meta.url);
 await writeFile(file,combined,{flag:'wx',mode:0o600});t.after(()=>unlink(file));
 const {default:worker,issueAdminToken}=await import(file.href);
 const staff={id:randomUUID(),email:'owner@example.invalid',role:'organizer_owner',scope_type:'all',is_active:true};
 const event={name:'隔離市集',organizer:'測試主辦',city:'台中市',address:'測試地址',start_date:'2027-01-09',end_date:'2027-01-10',deadline:'2027-01-07',application_url:'https://example.invalid/form',comment_url:'',fee:'',evidence:'隔離市集原文',categories:[]};
 let aiCalls=0,dbCalls=0,mode='ok';
 const env={SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',AUTH_SECRET:'isolated-auth-'+randomUUID(),JWT_SECRET:'isolated-jwt-'+randomUUID(),AI:{run:async(model,input)=>{
  aiCalls++;assert.equal(input.response_format.type,'json_schema');assert.equal(input.max_tokens,6000);
  assert.equal(JSON.parse(input.messages[1].content).source_text,event.evidence);
  if(mode==='revoked')staff.is_active=false;
  if(mode==='error')throw Error('synthetic AI quota');
  if(mode==='malformed')return {response:'not JSON'};
  return {response:JSON.stringify({events:[event]})};
 }}};
 const token=await issueAdminToken(staff,'tuibile',env);
 const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,env.SUPABASE_URL);assert.equal(u.pathname,'/rest/v1/staff','preview must never persist or fetch external URLs');
  dbCalls++;return Response.json([staff]);
 };
 const payload={_tenantId:'tuibile',email:staff.email,token,source_kind:'original',thread_month:'2027-01',thread_url:'https://www.facebook.com/groups/example/posts/123/',chunks:[event.evidence,event.evidence]};
 const req=(body=payload)=>worker.fetch(new Request('https://2bl-v7.ndiangrace.workers.dev/market-intel/preview',{method:'POST',headers:{Origin:'https://2b-love.com','Content-Type':'application/json'},body:JSON.stringify(body)}),env,{});
 const good=await req();assert.equal(good.status,200);const result=await good.json();
 assert.equal(result.requiresReview,true);assert.equal(result.completeCoverageVerified,false);
 assert.equal(result.rows.length,2);assert.equal(result.rows[0].record.status,'pending');assert.deepEqual(result.rows[1].issues,['possible_duplicate']);
 assert.equal(aiCalls,2);assert.ok(dbCalls>=3);
 mode='revoked';aiCalls=0;const denied=await req();assert.equal(denied.status,403);assert.equal(aiCalls,1);assert.equal((await denied.json()).rows,undefined);
 staff.is_active=true;mode='malformed';aiCalls=0;const malformed=await req();assert.equal(malformed.status,503);assert.equal(aiCalls,1);assert.equal((await malformed.json()).rows,undefined);
 mode='error';aiCalls=0;const failure=await req();assert.equal(failure.status,503);assert.equal(aiCalls,1);assert.doesNotMatch(await failure.text(),/synthetic AI quota/);
 delete env.AI;aiCalls=0;assert.equal((await req()).status,503);assert.equal(aiCalls,0);
});


test('shared photo endpoint accepts only fresh review nonce and rechecks withdrawal on each request',async t=>{
 const file=new URL('../reviewed-main/.shared-photo-'+randomUUID()+'.mjs',import.meta.url);
 await writeFile(file,combined,{flag:'wx',mode:0o600});t.after(()=>unlink(file));
 const {default:worker}=await import(file.href);
 const photo='33333333-3333-4333-8333-333333333333',store='11111111-1111-4111-8111-111111111111';
 const key='tuibile/'+store+'/'+photo+'.webp',image=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAoAAAAdQmcK3ov+BiOh/AAA=','base64');
 const env={SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',FRIENDLY_PHOTOS_ENABLED:'true'};
 let authorized=true,withdrawDuring=false,checks=0,downloads=0;
 const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,env.SUPABASE_URL);assert.equal(init.headers.Authorization,'Bearer synthetic');
  if(u.pathname==='/rest/v1/rpc/friendly_public_photo'){
   assert.deepEqual(JSON.parse(init.body),{p_photo:photo});checks++;
   return Response.json(authorized?{photo_id:photo,store_id:store,object_path:key}:null);
  }
  assert.equal(u.pathname,'/storage/v1/object/authenticated/friendly-alliance-photos/'+key);assert.equal(u.search,'');
  downloads++;if(withdrawDuring)authorized=false;
  return new Response(image,{headers:{'Content-Type':'image/webp'}});
 };
 const url='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/photo/'+photo;
 const get=(suffix='')=>worker.fetch(new Request(url+suffix),env,{});
 for(const invalid of ['?x=1','?review=short','?review='+'a'.repeat(32)+'&x=1','?review='+'a'.repeat(32)+'&review='+'b'.repeat(32)])assert.equal((await get(invalid)).status,404);
 assert.equal(checks,0);assert.equal(downloads,0);
 const canonical=await get();assert.equal(canonical.status,200);assert.match(canonical.headers.get('cache-control'),/no-store/);assert.deepEqual(Buffer.from(await canonical.arrayBuffer()),image);
 const fresh=await get('?review='+'a'.repeat(32));assert.equal(fresh.status,200);assert.deepEqual(Buffer.from(await fresh.arrayBuffer()),image);assert.equal(checks,4);assert.equal(downloads,2);
 authorized=false;assert.equal((await get('?review='+'b'.repeat(32))).status,404);assert.equal(downloads,2);
 authorized=true;withdrawDuring=true;assert.equal((await get('?review='+'c'.repeat(32))).status,404);assert.equal(downloads,3);assert.equal(checks,7);
});
