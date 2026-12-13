import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {buildPhotoWorker} from './build-photo-worker.mjs';

const reviewed=process.env.MAP_REVIEWED_WORKER;
const image=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAoAAAAdQmcK3ov+BiOh/AAA=','base64');
test('photo publication and withdrawal follow the real map database with private storage',{skip:!reviewed},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'alliance-public-photo-'));
 t.after(()=>rm(temp,{recursive:true,force:true}));
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon;create role authenticated;create role service_role;');
 for(const n of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read','public-photo'])
   await db.exec(await readFile(new URL(n+'.candidate.sql',import.meta.url),'utf8'));
 const id=randomUUID(),photo=randomUUID(),unused=randomUUID(),key='tuibile/'+id+'/'+photo+'.webp';
 await db.query("insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,slug,status,public_consent,latitude,longitude) values($1,'tuibile','import','合成店家','臺中市','測試路','test','active',true,24,120)",[id]);
 await db.query("insert into friendly_alliance.photos (id,store_id,object_path,public_consent) values ($1,$2,$3,true),($4,$2,'old-import/provider-path.webp',true)",[photo,id,key,unused]);
 await db.exec('set role anon');
 await a.rejects(db.query('select public.friendly_public_photo($1)',[photo]),/permission denied/);
 await db.exec('reset role;set role authenticated');
 await a.rejects(db.query('select public.friendly_public_photo($1)',[photo]),/permission denied/);
 await db.exec('reset role');
 const path=join(temp,'candidate.mjs');
 await writeFile(path,await buildPhotoWorker(await readFile(reviewed,'utf8')),{mode:0o600});
 const {default:worker}=await import(pathToFileURL(path).href);
 const env={SUPABASE_URL:'https://db.example.invalid',SUPABASE_KEY:'synthetic-service',FRIENDLY_PHOTOS_ENABLED:'true'};
 const host='https://2bl-v7.ndiangrace.workers.dev';
 const url=host+'/friendly-alliance/photo/'+photo;
 const get=(url,v=env)=>worker.fetch(new Request(url),v,{waitUntil:()=>{}});
 const map=()=>get(host+'/?tenant=tuibile&action=getFriendlyMap').then(r=>r.json());
 let downloads=0,duringDownload=null,asset=image,assetType='image/webp';
 const fetch0=globalThis.fetch;
 globalThis.fetch=async(input,options={})=>{
   const u=new URL(String(input));a.equal(u.origin,'https://db.example.invalid');
   if(u.pathname.startsWith('/storage/')){
     a.equal(u.pathname,'/storage/v1/object/authenticated/friendly-alliance-photos/'+key);
     a.equal(options.headers.Authorization,'Bearer synthetic-service');a.equal(options.redirect,'error');
     downloads++;
     if(duringDownload)await duringDownload();
     return new Response(asset,{headers:{'Content-Type':assetType}});
   }
   const fn=u.pathname.split('/').at(-1),p=JSON.parse(options.body);
   a.ok(['friendly_public_photo','friendly_map_page'].includes(fn));
   await db.exec('set role service_role');
   try{
     const args=Object.values(p),marks=args.map((_,i)=>'$'+(i+1)).join(',');
     return Response.json((await db.query('select public.'+fn+'('+marks+') result',args)).rows[0].result);
   }finally{await db.exec('reset role');}
 };
 t.after(()=>{globalThis.fetch=fetch0;});
 const m=await map();a.deepEqual(m.stores[0].photos,[url]);
 a.doesNotMatch(JSON.stringify(m),/private|object_path|db\.example\.invalid|old-import/);
 a.equal((await get(url,{...env,FRIENDLY_PHOTOS_ENABLED:'false'})).status,404);
 a.equal((await get(host+'/friendly-alliance/photo/'+unused)).status,404);
 a.equal(downloads,0);
 const response=await get(url);
 a.equal(response.status,200);
 a.equal(response.headers.get('Content-Type'),'image/webp');
 a.match(response.headers.get('Cache-Control'),/no-store/);
 a.deepEqual(Buffer.from(await response.arrayBuffer()),image);
 await db.query('update friendly_alliance.photos set public_consent=false where id=$1',[photo]);
 a.deepEqual((await map()).stores[0].photos,[]);
 a.equal((await get(url)).status,404);a.equal(downloads,1);
 await db.query('update friendly_alliance.photos set public_consent=true where id=$1',[photo]);
 duringDownload=()=>db.query("update friendly_alliance.stores set status='paused' where id=$1",[id]);
 a.equal((await get(url)).status,404);a.equal(downloads,2);
 a.deepEqual((await map()).stores,[]);
 a.equal((await get(url)).status,404);a.equal(downloads,2);
 duringDownload=null;
 await db.query("update friendly_alliance.stores set status='paused',public_consent=false where id=$1",[id]);
 a.equal((await get(url)).status,404);a.equal(downloads,2);
 await db.query("update friendly_alliance.stores set status='active',public_consent=true where id=$1",[id]);
 asset='not approved media';assetType='text/html';
 a.equal((await get(url)).status,404);
});
