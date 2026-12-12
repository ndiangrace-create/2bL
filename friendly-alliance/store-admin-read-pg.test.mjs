import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {readFriendlyStoreAdmin} from './store-admin-read-api.mjs';
import {reviewFriendlyStore} from './store-review-api.mjs';

test('owner queue returns a minimal list and exact private detail',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for(const f of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'])
    await db.exec(await readFile(new URL(f+'.candidate.sql',import.meta.url),'utf8'));
  const app={city:'臺中市',address:'測試街',owner_name:'測試專員',
    email:'private@example.invalid',public_consent:true,kinds:['consignment'],
    consignment_url:'https://example.invalid/store-form',private_terms:'不公開費用'};
  for(const name of ['樣本甲','樣本乙','樣本丙'])
    await db.query("select public.friendly_submit_store_application('tuibile',$1,$2)",[randomUUID(),{...app,name}]);
  await db.query("insert into friendly_alliance.stores(tenant_id,source,name,city,address,slug) values('other','manual','他牌','臺中市','測試','outside')");
  const [{id:outside}]=(await db.query("select id from friendly_alliance.stores where tenant_id='other'")).rows;
  const auth={_tenantId:'tuibile',email:'test@example.invalid',token:'synthetic-test'};
  const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:randomUUID()};
  let calls=0;
  const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
  const rpc=(_,fn,p)=>role('service_role',async()=>{
    calls++;
    a.ok(['friendly_review_store','friendly_store_admin_read'].includes(fn));
    return (await db.query('select public.'+fn+'($1,$2,$3,$4,$5,$6) result',Object.values(p))).rows[0].result;
  });
  const read=(opts={},actor=owner)=>readFriendlyStoreAdmin({env:{},body:{...auth,...opts},loadFreshAdminAuthorization:async()=>actor,dbRpc:rpc});
  const review=(storeId,revision,reviewAction,change)=>reviewFriendlyStore({env:{},body:{...auth,storeId,revision,reviewAction,change},loadFreshAdminAuthorization:async()=>owner,dbRpc:rpc});
  await t.test('denies unauthenticated and limited roles before touching store records',async ()=>{
    for(const actor of [null,{...owner,role:'session_admin'},{...owner,scopeType:'event'}])
      a.equal((await read({},actor)).status,403);
    a.equal((await read({_tenantId:'other'})).status,403);
    a.equal(calls,0);
    await role('anon',()=>a.rejects(db.query("select public.friendly_store_admin_read('tuibile',$1,'pending',null,5,null)",[owner.staffId]),/permission denied/));
  });
  let first;
  await t.test('queue paginates without repeating, exposing contact details, or including other tenants',async ()=>{
    const r=await read({limit:2}); a.equal(r.status,200);
    first=r.rows[0].id;
    a.equal(r.rows.length,2);a.equal(r.nextCursor,r.rows[1].id);
    const second=await read({limit:2,after:r.nextCursor});a.equal(second.rows.length,1);a.equal(second.nextCursor,null);
    a.equal(new Set([...r.rows,...second.rows].map(x=>x.id)).size,3);
    a.doesNotMatch(JSON.stringify([r,second]),/private|不公開費用|測試街|他牌|store-form/);
    a.equal((await read({storeId:outside})).status,404);
    a.equal((await read({after:'invalid'})).status,400);
  });
  await t.test('exact owner detail has contact, review notes and current revision',async ()=>{
    const r=await read({storeId:first.toUpperCase()});a.equal(r.store.revision,0);
    a.equal(r.store.contact.email,app.email);a.equal(r.store.offers[0].verified,false);
    a.equal((await review(first,0,'status',{status:'discussing',note:'約洽談'})).revision,1);
    a.equal((await read()).rows.length,2);
    a.equal((await read({storeStatus:'discussing'})).rows[0].id,first);
    const latest=(await read({storeId:first})).store;
    a.equal(latest.revision,1);a.equal(latest.recent_reviews[0].note,'約洽談');
    a.equal(latest.offers[0].private_terms,app.private_terms);
  });
});
