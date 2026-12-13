import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {buildOwnerWorker} from './build-owner-worker.mjs';

const reviewed=process.env.MAP_REVIEWED_WORKER;
test('reviewed 2BL Worker verifies current owner before accessing alliance administration',{skip:!reviewed},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'2bl-owner-stage-'));t.after(()=>rm(temp,{recursive:true,force:true}));
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon;create role authenticated;create role service_role;');
 for(const n of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'])
   await db.exec(await readFile(new URL(n+'.candidate.sql',import.meta.url),'utf8'));
 const base=await readFile(reviewed,'utf8');
 await a.rejects(buildOwnerWorker(base+'x'),/differs/);
 const path=join(temp,'owner-worker.mjs');
 // The reviewed fixture already exposes its issuer; use it only with synthetic inputs.
 await writeFile(path,await buildOwnerWorker(base),{mode:0o600});
 const {default:worker,issueAdminToken}=await import(pathToFileURL(path).href);
 const env={JWT_SECRET:'isolated-synthetic-jwt',AUTH_SECRET:'isolated-synthetic-session',SUPABASE_URL:'https://db.example.invalid',SUPABASE_KEY:'synthetic-service'};
 const origin='https://2b-love.com',target='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/admin';
 const owner={id:randomUUID(),email:'owner@example.invalid',role:'organizer_owner',normalized_role:'organizer_owner',scope_type:'all',is_active:true};
 const token=await issueAdminToken(owner,'tuibile',env);
 let fresh={...owner};
 const platform={id:randomUUID(),email:owner.email,role:'platform_super_admin',normalized_role:'platform_super_admin',is_active:true};
 const platformToken=await issueAdminToken(platform,'platform',env);
 let platformEnabled=true;
 const called=[];
 const rpc={friendly_store_admin_read:6,friendly_add_store_rows:4,friendly_review_store:6,friendly_map_page:7};
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async(input,options={})=>{
   const u=new URL(String(input));a.equal(u.origin,'https://db.example.invalid');
   called.push(u.pathname);
   if(u.pathname==='/rest/v1/platform_staff')return Response.json(platformEnabled?[platform]:[]);
   if(u.pathname==='/rest/v1/staff'){
     if(!u.searchParams.has('tenant_id'))return Response.json([]);
     a.equal(u.searchParams.get('tenant_id'),'eq.tuibile');
     return Response.json(fresh?[fresh]:[]);
   }
   const name=u.pathname.split('/').at(-1);
   a.ok(Object.hasOwn(rpc,name),'Unexpected staging database function '+name);
   a.equal(options.method,'POST');
   await db.exec('set role service_role');
   try {
     const marks=Array.from({length:rpc[name]},(_,i)=>'$'+(i+1)).join(',');
     return Response.json((await db.query('select public.'+name+'('+marks+') data',Object.values(JSON.parse(options.body)))).rows[0].data);
   } finally {await db.exec('reset role');}
 };
 t.after(()=>{globalThis.fetch=oldFetch;});
 const ask=(action,payload={},over={})=>worker.fetch(new Request(target+(over.query??'?tenant=tuibile'),{
   method:'POST',headers:{Origin:over.origin??origin,'Content-Type':'application/json'},
   body:JSON.stringify({action,payload,email:owner.email,token:over.token??token})
 }),env,{waitUntil:()=>{}});
 const pre=await worker.fetch(new Request(target+'?tenant=tuibile',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}}),env,{});
 a.equal(pre.status,204);a.equal(pre.headers.get('Access-Control-Allow-Origin'),origin);
 a.equal((await ask('readFriendlyStoreAdmin',{},{origin:'https://unrelated.example.invalid'})).status,403);
 a.equal((await ask('readFriendlyStoreAdmin',{},{query:'?tenant=other'})).status,404);
 a.equal((await ask('readFriendlyStoreAdmin',{},{token:'synthetic-invalid-token'})).status,403);
 a.equal(called.length,0);
 const blank=await ask('readFriendlyStoreAdmin');
 a.equal(blank.status,200);a.match(blank.headers.get('Cache-Control'),/no-store/);
 a.deepEqual((await blank.json()).rows,[]);
 const added=await ask('addFriendlyStoreRows',{source:'manual',rows:[{request_id:randomUUID(),shop:{name:'總管合成店家',city:'臺中市',address:'測試路'}}]});
 a.equal(added.status,200);a.equal((await added.json()).rows[0].outcome,'added');
 const after=(await (await ask('readFriendlyStoreAdmin')).json()).rows;
 a.equal(after.length,1);
 const storeId=after[0].id;
 a.equal((await ask('reviewFriendlyStore',{storeId,revision:0,reviewAction:'public_consent',change:{consent:true,note:'合成測試'}})).status,200);
 a.equal((await ask('reviewFriendlyStore',{storeId,revision:1,reviewAction:'status',change:{status:'active',latitude:24,longitude:120}})).status,200);
 const map=await worker.fetch(new Request('https://2bl-v7.ndiangrace.workers.dev/?tenant=tuibile&action=getFriendlyMap'),env,{waitUntil:()=>{}});
 a.equal((await map.json()).stores[0].name,'總管合成店家');
 fresh={...owner,is_active:false};
 const before=called.filter(x=>x.endsWith('/friendly_review_store')).length;
 a.equal((await ask('reviewFriendlyStore',{storeId,revision:2,reviewAction:'status',change:{status:'paused'}})).status,403);
 a.equal(called.filter(x=>x.endsWith('/friendly_review_store')).length,before);
 fresh={...owner,scope_type:'event'};
 a.equal((await ask('readFriendlyStoreAdmin')).status,403);
 const platformQueue=await ask('readFriendlyStoreAdmin',{storeStatus:'active'},{token:platformToken});
 a.equal(platformQueue.status,200);
 a.equal((await platformQueue.json()).rows.length,1);
 a.equal((await ask('readFriendlyStoreAdmin',{},{token:platformToken,query:'?tenant=other'})).status,404);
 platformEnabled=false;
 a.equal((await ask('readFriendlyStoreAdmin',{},{token:platformToken})).status,403);
 const legacy=await worker.fetch(new Request('https://2b-love.com/s/session/SES_example'),env,{waitUntil:()=>{}});
 a.equal(legacy.status,302);a.equal(legacy.headers.get('Location'),'https://2b-love.com/?page=session&ses=SES_example');
});
