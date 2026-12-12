import { readFile } from 'node:fs/promises';
import { strict as a } from 'node:assert';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readFriendlyMap } from './public-map-api.mjs';

test('actual PostgreSQL candidate → existing Worker adapter', async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for(const path of ['schema.candidate.sql','public-map-rpc.candidate.sql']) await db.exec(await readFile(new URL(path,import.meta.url),'utf8'));
  const ids=['10000000-0000-4000-a000-000000000001','10000000-0000-4000-a000-000000000002','10000000-0000-4000-a000-000000000003','10000000-0000-4000-a000-000000000004'];
  for(const [i,name,tenant,city,status,consent] of [[0,'光盒','tuibile','臺中市','active',true],[1,'小島','tuibile','澎湖縣','active',true],[2,'草稿','tuibile','臺中市','pending',false],[3,'其他租戶','other','臺中市','active',true]])
    await db.query("insert into friendly_alliance.stores (id,tenant_id,source,name,city,address,latitude,longitude,product_categories,slug,status,public_consent) values ($1,$2,'import',$3,$4,$5,24,120,array['紙品'],$6,$7,$8)",[ids[i],tenant,name,city,'合成測試地址','test-'+i,status,consent]);
  await db.query("insert into friendly_alliance.contacts(store_id, email, internal_notes) values ($1,'private@example.invalid','privatenote')",[ids[0]]);
  await db.query("insert into friendly_alliance.photos(store_id,object_path,public_consent) values ($1,'private-object',true)",[ids[0]]);
  await db.query("insert into friendly_alliance.offers(store_id,kind,private_terms) values ($1,'consignment','privateprice'),($2,'consignment','privateprice')",[ids[0],ids[2]]);
  const call = async (_,f,p) => {
    a.equal(f,'friendly_map_page');
    await db.exec('set role service_role');
    try { return (await db.query('select public.friendly_map_page($1,$2,$3,$4,$5,$6,$7) as data',Object.values(p))).rows[0].data; }
    finally { await db.exec('reset role'); }
  };
  const read = (p={}) => readFriendlyMap({env:{},p:{_tenantId:'tuibile',...p},dbRpc:call});
  const get = async p=>{const r=await read(p); a.equal(r.ok,true); return r.stores;};
  await t.test('missing link imports into pending; no unverified consignment CTA or private fields', async ()=>{
    const result=await get({city:'台中市'});
    a.deepEqual(result.map(x=>[x.name,x.photos,x.offers]),[['光盒',[],[]]]);
    a.doesNotMatch(JSON.stringify(result),/private|example/);
    a.deepEqual(await get({kind:'consignment'}),[]);
    a.equal((await read({slug:'test-2'})).status,404);
    a.equal((await read({slug:'test-3'})).status,404);
  });
  await t.test('server filters islands, search and cursor over approved public stores only', async ()=>{
    a.deepEqual((await get({city:'澎湖縣',category:'紙品',q:'小島'})).map(x=>x.name),['小島']);
    const page=await read({limit:1}); a.equal(page.next_cursor,ids[0]);
    const next=await read({after:page.next_cursor,limit:1}); a.equal(next.stores[0].name,'小島'); a.equal(next.next_cursor,null);
  });
  await t.test('verified external form is public; changing URL or pausing removes it', async ()=>{
    const ok='https://example.invalid/open-form', changed='https://example.invalid/unverified';
    await db.query("update friendly_alliance.offers set application_url=$2 where store_id=$1",[ids[0],ok]);
    await db.query("update friendly_alliance.offers set application_verified_url=$2,application_verified_at=now() where store_id=$1 and application_url=$2",[ids[0],ok]);
    a.equal((await get({kind:'consignment'}))[0].offers[0].application_url,ok);
    await db.query("update friendly_alliance.offers set application_url=$2 where store_id=$1",[ids[0],changed]);
    a.deepEqual(await get({kind:'consignment'}),[]);
    a.doesNotMatch(JSON.stringify(await get({slug:'test-0'})),/unverified/);
    await db.query("update friendly_alliance.offers set application_url=$2 where store_id=$1",[ids[0],ok]);
    a.deepEqual(await get({kind:'consignment'}),[]);
    await db.query("update friendly_alliance.stores set status='paused' where id=$1",[ids[0]]);
    a.equal((await read({slug:'test-0'})).status,404);
    await db.query("update friendly_alliance.stores set status='active' where id=$1",[ids[0]]);
    a.deepEqual((await get({slug:'test-0'}))[0].offers,[]);
  });
  await t.test('anonymous and authenticated roles cannot access direct tables or Worker RPC', async ()=>{
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      try {
        await a.rejects(db.query('select * from friendly_alliance.contacts'),/permission denied/i);
        await a.rejects(db.query("select public.friendly_map_page('','','','','',null,2)"),/permission denied/i);
      } finally { await db.exec('reset role'); }
    }
  });
});
