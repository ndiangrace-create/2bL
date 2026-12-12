import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {addFriendlyStoreRows} from './store-admin-intake-api.mjs';
import {reviewFriendlyStore} from './store-review-api.mjs';
import {readFriendlyMap} from './public-map-api.mjs';

test('manual and batch intake share the existing review and map',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for(const f of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake'])
    await db.exec(await readFile(new URL(f+'.candidate.sql',import.meta.url),'utf8'));
  const staffId=randomUUID();
  const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId};
  const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
  const names={friendly_add_store_rows:4,friendly_review_store:6,friendly_map_page:7};
  let calls=0;
  const rpc=(_,fn,p)=>role('service_role',async()=>{
    a.ok(Object.hasOwn(names,fn));
    if(fn==='friendly_add_store_rows')calls++;
    const args=Array.from({length:names[fn]},(_,i)=>'$'+(i+1)).join(',');
    return (await db.query('select public.'+fn+'('+args+') result',Object.values(p))).rows[0].result;
  });
  const auth={_tenantId:'tuibile',email:'test@example.invalid',token:'synthetic-test'};
  const add=(rows,source='import',actor=owner)=>addFriendlyStoreRows({env:{},body:{...auth,rows,source},loadFreshAdminAuthorization:async()=>actor,dbRpc:rpc});
  const review=(storeId,revision,reviewAction,change)=>reviewFriendlyStore({env:{},body:{...auth,storeId,revision,reviewAction,change},loadFreshAdminAuthorization:async()=>owner,dbRpc:rpc});
  const map=async()=>{const r=await readFriendlyMap({env:{},p:{_tenantId:'tuibile'},dbRpc:rpc});a.equal(r.ok,true);return r.stores;};
  const row=(name,address='測試８號',city='台中市')=>({request_id:randomUUID(),shop:{name,city,address}});
  const manual=row('測試 Ａ');
  const imported=row('測試乙','測試２號','澎湖縣');
  const batch=[imported,row('', '無店名'),row('測試a','測試8號','臺中市'),row('測試丙','測試3號','澎湖縣')];
  await t.test('non-owner cannot create stores through the adapter or direct role',async ()=>{
    a.equal((await add([manual],'manual',{...owner,role:'session_admin'})).status,403);
    a.equal(calls,0);
    await role('authenticated',()=>a.rejects(db.query("select public.friendly_add_store_rows('tuibile',$1,'manual',$2)",[staffId,[manual]]),/permission denied/));
  });
  await t.test('incomplete existing contact, valid rows, mixed invalid rows and duplicates',async ()=>{
    a.deepEqual((await add([manual],'manual')).rows,[{row:1,outcome:'added'}]);
    a.deepEqual((await add(batch)).rows.map(x=>x.outcome),['added','invalid','duplicate','added']);
    a.deepEqual((await add(batch)).rows.map(x=>x.outcome),['replayed','invalid','replayed','replayed']);
    const data=(await db.query('select source,status,public_consent from friendly_alliance.stores order by source')).rows;
    a.deepEqual(data.map(x=>x.source),['import','import','manual']);
    a.ok(data.every(x=>x.status==='pending'&&!x.public_consent));
    a.deepEqual(await map(),[]);
  });
  await t.test('owner documents consent before publishing; withdrawal hides immediately',async ()=>{
    const [{id}]=(await db.query("select id from friendly_alliance.stores where source='manual'")).rows;
    a.equal((await review(id,0,'status',{status:'active',latitude:24,longitude:120})).status,422);
    a.equal((await review(id,0,'public_consent',{consent:true})).status,400);
    a.equal((await review(id,0,'public_consent',{consent:true,note:'合成書面同意'})).revision,1);
    a.deepEqual(await map(),[]);
    a.equal((await review(id,1,'status',{status:'active',latitude:24,longitude:120})).revision,2);
    a.equal((await map()).length,1);
    a.equal((await review(id,2,'public_consent',{consent:false,note:'合成撤回'})).storeStatus,'paused');
    a.deepEqual(await map(),[]);
    const logs=(await db.query('select actor_id,action from friendly_alliance.review_log order by id')).rows;
    a.deepEqual(logs.map(x=>x.action),['intake_manual','intake_import','intake_import','public_consent','status','public_consent']);
    a.ok(logs.every(x=>x.actor_id===staffId));
  });
  await t.test('unexpected DB failure does not leave a partial batch',async()=>{
    await db.exec("alter table friendly_alliance.stores add constraint synthetic_failure check(name<>'錯誤樣本')");
    a.equal((await add([row('不能部分寫入'),row('錯誤樣本')])).status,503);
    a.equal((await db.query("select count(*)::int n from friendly_alliance.stores where name='不能部分寫入'")).rows[0].n,0);
  });
});
