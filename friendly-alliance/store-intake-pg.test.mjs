import { readFile } from 'node:fs/promises';
import { strict as a } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFriendlyMap } from './public-map-api.mjs';

test('store applications use the same store lifecycle as the public map', async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for(const file of ['schema.candidate.sql','public-map-rpc.candidate.sql','store-intake.candidate.sql']) {
    await db.exec(await readFile(new URL(file,import.meta.url),'utf8'));
  }
  await db.exec(await readFile(new URL('store-review.candidate.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('store-admin-read.candidate.sql',import.meta.url),'utf8'));
  const role = async (name, fn) => {
    await db.exec('set role '+name);
    try { return await fn(); } finally { await db.exec('reset role'); }
  };
  const valid = {name:'測試 Ａ 店',city:'台中市',address:'測試街 ８ 號',owner_name:'測試專員',
    email:'test-contact@example.invalid',public_consent:true,kinds:['popup','consignment'],
    consignment_url:'https://example.invalid/store-form',private_terms:'不公開費用'};
  const request = randomUUID();
  const apply=(data=valid,id=request,tenant='tuibile',actor='service_role')=>role(actor,async ()=>
    (await db.query('select public.friendly_submit_store_application($1,$2,$3) result',[tenant,id,data])).rows[0].result);
  const map=async ()=>{
    const result=await readFriendlyMap({env:{},p:{_tenantId:'tuibile'},dbRpc:(_,name,params)=>
      role('service_role',async()=>{
        a.equal(name,'friendly_map_page');
        return (await db.query('select public.friendly_map_page($1,$2,$3,$4,$5,$6,$7) result',Object.values(params))).rows[0].result;
      })});
    a.equal(result.ok,true);
    return result.stores;
  };
  await t.test('pending and private; nothing appears on the map even with consent', async ()=>{
    a.deepEqual(await apply(),{accepted:true});
    const {rows:[row]}=await db.query('select * from friendly_alliance.stores');
    a.equal(row.source,'application');
    a.equal(row.status,'pending');
    a.equal(row.latitude,null);
    a.equal(row.city,'臺中市');
    const {rows:[contact]}=await db.query('select * from friendly_alliance.contacts');
    a.equal(contact.email,valid.email);
    const {rows:[offer]}=await db.query("select * from friendly_alliance.offers where kind='consignment'");
    a.equal(offer.application_url,valid.consignment_url);
    a.equal(offer.application_verified_at,null);
    a.equal(offer.private_terms,valid.private_terms);
    a.equal((await map()).length,0);
  });
  await t.test('retries, duplicate text variants and idempotency conflicts do not add rows', async ()=>{
    a.deepEqual(await apply({...valid,kinds:valid.kinds.toReversed()}),{accepted:true});
    a.deepEqual(await apply({...valid,name:'測試a店',address:'測試街8號'},randomUUID()),{accepted:true});
    await a.rejects(apply({...valid,address:'另一處'}),/request ID already used/);
    a.equal((await db.query('select count(*)::int n from friendly_alliance.stores')).rows[0].n,1);
  });
  await t.test('additive photo migration preserves old receipts, keeps new photo private',async()=>{
    await db.exec(await readFile(new URL('releases/venue-photo-link.atomic.sql',import.meta.url),'utf8'));
    a.deepEqual(await apply(),{accepted:true});
    const photo='https://photos.example.invalid/album';
    const added={...valid,name:'照片測試店',venue_photo_url:photo,public_consent:false};
    await apply(added,randomUUID());
    const {rows:[s]}=await db.query("select id from friendly_alliance.stores where name='照片測試店'");
    const detail=await role('service_role',async()=> (await db.query("select public.friendly_store_admin_read('tuibile',$1,'pending',null,20,$2) data",[randomUUID(),s.id])).rows[0].data);
    a.equal(detail.store.contact.venue_photo_url,photo);
    await a.rejects(apply({...added,name:'錯誤網址店',venue_photo_url:'http://photos.example.invalid'},randomUUID()),/invalid website URL/);
    await db.query("update friendly_alliance.stores set public_consent=true,status='active',latitude=24,longitude=120 where id=$1",[s.id]);
    const visible=await map();
    a.ok(visible.some(x=>x.name===added.name));
    a.doesNotMatch(JSON.stringify(visible),/photos\.example/);
    await db.query("update friendly_alliance.stores set status='paused',public_consent=false where id=$1",[s.id]);
  });
  await t.test('missing information, different tenant and direct public roles fail closed',async ()=>{
    await a.rejects(apply(valid,randomUUID(),'other'),/invalid application/);
    await a.rejects(apply({...valid,city:'不存在'},randomUUID()),/invalid city/);
    await a.rejects(apply({...valid,public_consent:'true'},randomUUID()),/incomplete/);
    await a.rejects(apply({...valid,consignment_url:'http://example.invalid'},randomUUID()),/invalid website URL/);
    for(const r of ['anon','authenticated']) await a.rejects(apply(valid,randomUUID(),'tuibile',r),/permission denied/);
    a.equal((await db.query('select count(*)::int n from friendly_alliance.intake_receipts')).rows[0].n,3);
  });
  await t.test('store-owned form is optional and downstream insert failure rolls back the entire submission',async ()=>{
    const second={...valid,name:'測試乙店',consignment_url:null,public_consent:false};
    const key=randomUUID();
    await db.exec("alter table friendly_alliance.contacts add constraint synthetic_failure check(owner_name <> '回滾樣本')");
    await a.rejects(apply({...second,owner_name:'回滾樣本'},key),/synthetic_failure/);
    a.equal((await db.query("select count(*)::int n from friendly_alliance.stores where name='測試乙店'")).rows[0].n,0);
    a.deepEqual(await apply(second,key),{accepted:true});
    a.equal((await map()).length,0);
  });
  await t.test('only the accepted review state can surface map fields, without contact or unverified links',async ()=>{
    await db.query("update friendly_alliance.stores set status='active',latitude=24,longitude=120 where public_consent");
    const data=(await map());
    a.equal(data.length,1);
    a.equal(data[0].name,valid.name);
    a.doesNotMatch(JSON.stringify(data),/回滾|test-contact|不公開費用|store-form/);
  });
});
