import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {buildApplicationWorker} from './build-application-worker.mjs';

const reviewed=process.env.MAP_REVIEWED_WORKER;
test('public recruitment validates then files a private application in the existing 2BL store queue',{skip:!reviewed},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'alliance-application-'));
 t.after(()=>rm(temp,{recursive:true,force:true}));
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon;create role authenticated;create role service_role;');
 for(const n of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'])
   await db.exec(await readFile(new URL(n+'.candidate.sql',import.meta.url),'utf8'));
 const raw=await readFile(reviewed,'utf8');
 await a.rejects(buildApplicationWorker(raw+'x'),/differs/);
 const path=join(temp,'app-worker.mjs');
 await writeFile(path,await buildApplicationWorker(raw),{mode:0o600});
 const {default:worker,issueAdminToken}=await import(pathToFileURL(path).href);
 const home='https://2b-love.com';
 const api='https://2bl-v7.ndiangrace.workers.dev';
 const owner={id:randomUUID(),email:'test-owner@example.invalid',role:'organizer_owner',normalized_role:'organizer_owner',scope_type:'all',is_active:true};
 let admit=true, verify={success:true,hostname:'2b-love.com',action:'friendly_store_application'},checks=0,submissions=0;
 const env={JWT_SECRET:'fixture-jwt',AUTH_SECRET:'fixture-session',SUPABASE_URL:'https://db.example.invalid',SUPABASE_KEY:'fixture-service',
   FRIENDLY_APPLICATION_ENABLED:'true',FRIENDLY_TURNSTILE_SITE_KEY:'fixture-site-key',FRIENDLY_TURNSTILE_SECRET:'fixture-secret',
   FRIENDLY_APPLICATION_LIMITER:{limit:async({key})=>{a.equal(key,'friendly-store-application:192.0.2.1');return {success:admit};}}};
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async(input,options={})=>{
   const u=new URL(String(input));
   if(u.href==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){
     checks++;
     a.deepEqual(JSON.parse(options.body),{secret:'fixture-secret',response:'fixture-challenge',remoteip:'192.0.2.1'});
     return Response.json(verify);
   }
   a.equal(u.origin,'https://db.example.invalid');
   if(u.pathname==='/rest/v1/staff')return Response.json([owner]);
   const name=u.pathname.split('/').at(-1);
   const rpc={friendly_submit_store_application:3,friendly_store_admin_read:6,friendly_review_store:6,friendly_map_page:7};
   a.ok(Object.hasOwn(rpc,name));
   if(name==='friendly_submit_store_application')submissions++;
   await db.exec('set role service_role');
   try{
     const marks=Array.from({length:rpc[name]},(_,i)=>'$'+(i+1)).join(',');
     return Response.json((await db.query('select public.'+name+'('+marks+') data',Object.values(JSON.parse(options.body)))).rows[0].data);
   }finally{await db.exec('reset role');}
 };
 t.after(()=>{globalThis.fetch=oldFetch;});
 const ctx={waitUntil:()=>{}};
 const send=(path,init={},v=env)=>worker.fetch(new Request(api+path,init),v,ctx);
 const config=(v=env)=>send('/friendly-shops/apply-config?tenant=tuibile',{headers:{Origin:home}},v);
 const disabled={...env,FRIENDLY_APPLICATION_LIMITER:null};
 a.deepEqual(await (await config(disabled)).json(),{ready:false});
 const configuration=await config();
 a.equal(configuration.headers.get('Access-Control-Allow-Origin'),home);
 a.deepEqual(await configuration.json(),{ready:true,site_key:'fixture-site-key',action:'friendly_store_application'});
 const url='/friendly-shops/apply?tenant=tuibile';
 const pre=await send(url,{method:'OPTIONS',headers:{Origin:home,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
 a.equal(pre.status,204);
 const data={request_id:randomUUID(),turnstile_token:'fixture-challenge',application:{name:'招募合成商店',city:'臺中市',address:'測試路',
   owner_name:'限內部測試',email:'private@example.invalid',public_consent:true,kinds:['consignment'],consignment_url:'https://shop.example.invalid/form'}};
 const submit=(body=data,v=env)=>send(url,{method:'POST',headers:{Origin:home,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)},v);
 a.equal((await submit(data,disabled)).status,503);
 admit=false;
 a.equal((await submit()).status,429);
 admit=true;
 a.equal((await submit({...data,application:{...data.application,notes:'not in form'}})).status,400);
 a.equal((await submit({...data,application:{...data.application,description:'a'.repeat(16384)}})).status,413);
 a.equal(checks,0);
 verify={success:false};
 a.equal((await submit()).status,422);
 verify={success:true,hostname:'2b-love.com',action:'different-form'};
 a.equal((await submit()).status,422);
 a.equal(submissions,0);
 verify.action='friendly_store_application';
 for(let i=0;i<2;i++){
   const result=await submit();
   a.equal(result.status,202);
   a.match(result.headers.get('Cache-Control'),/no-store/);
   a.deepEqual(await result.json(),{accepted:true});
 }
 const token=await issueAdminToken(owner,'tuibile',env);
 const manage=(action,payload)=>send('/friendly-alliance/admin?tenant=tuibile',{method:'POST',
   headers:{Origin:home,'Content-Type':'application/json'},body:JSON.stringify({action,payload,email:owner.email,token})});
 const {rows}=await (await manage('readFriendlyStoreAdmin',{})).json();
 a.equal(rows.length,1);
 a.equal(rows[0].status,'pending');
 const map=()=>send('/?tenant=tuibile&action=getFriendlyMap').then(r=>r.json());
 a.deepEqual((await map()).stores,[]);
 const r=await manage('reviewFriendlyStore',{storeId:rows[0].id,revision:0,reviewAction:'status',change:{status:'active',latitude:24,longitude:120}});
 a.equal(r.status,200);
 const pub=(await map()).stores;
 a.equal(pub[0].name,'招募合成商店');
 a.doesNotMatch(JSON.stringify(pub),/private@example|限內部測試|shop\.example/);
});
