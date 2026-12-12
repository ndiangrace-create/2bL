import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {reviewFriendlyStore} from './store-review-api.mjs';
import {readFriendlyMap} from './public-map-api.mjs';

test('isolated intake → owner review → map → pause → restore',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for(const f of ['schema','public-map-rpc','store-intake','store-review'])
    await db.exec(await readFile(new URL(f+'.candidate.sql',import.meta.url),'utf8'));
  const form='https://example.invalid/store-form';
  const app={name:'審核樣本',city:'臺中市',address:'測試',owner_name:'測試專員',
    email:'private@example.invalid',public_consent:true,kinds:['consignment'],consignment_url:form};
  await db.query("select public.friendly_submit_store_application('tuibile',$1,$2)",[randomUUID(),app]);
  await db.query("select public.friendly_submit_store_application('tuibile',$1,$2)",[randomUUID(),{...app,name:'不公開樣本',public_consent:false}]);
  const stores=(await db.query('select id,public_consent from friendly_alliance.stores')).rows;
  const id=stores.find(x=>x.public_consent).id;
  const noConsent=stores.find(x=>!x.public_consent).id;
  const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:randomUUID()};
  const role=async (name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
  const names={friendly_review_store:6,friendly_map_page:7};
  let calls=0;
  const rpc=(_,fn,p)=>role('service_role',async ()=>{
    a.ok(Object.hasOwn(names,fn)); if(fn==='friendly_review_store')calls++;
    const args=Array.from({length:names[fn]},(_,i)=>'$'+(i+1)).join(',');
    return (await db.query('select public.'+fn+'('+args+') result',Object.values(p))).rows[0].result;
  });
  const review=(revision,reviewAction,change,actor=owner,storeId=id,_tenantId='tuibile')=>reviewFriendlyStore({
    env:{},body:{_tenantId,token:'synthetic',email:'test@example.invalid',storeId,revision,reviewAction,change},
    loadFreshAdminAuthorization:async (...p)=>{a.equal(p[3],'tuibile');return actor;},dbRpc:rpc
  });
  const map=async (kind)=>{const r=await readFriendlyMap({env:{},p:{_tenantId:'tuibile',kind},dbRpc:rpc});a.equal(r.ok,true);return r.stores;};
  await t.test('denied roles or tenant never reach write RPC',async ()=>{
    for(const actor of [null,{...owner,role:'platform_super_admin'},{...owner,scopeType:'event'},{...owner,tenantId:'other'},{...owner,staffId:''}])
      a.equal((await review(0,'status',{status:'discussing'},actor)).status,403);
    a.equal((await review(0,'status',{status:'discussing'},owner,id,'other')).status,403);
    a.equal(calls,0);
    await role('anon',()=>a.rejects(db.query("select public.friendly_review_store('tuibile',$1,$2,0,'status',$3)",[owner.staffId,id,{status:'active'}]),/permission denied/));
  });
  await t.test('pending and discussing stay private; approval requires consent and coordinates',async ()=>{
    a.deepEqual(await map(),[]);
    a.equal((await review(0,'status',{status:'active'})).status,422);
    a.equal((await review(0,'status',{status:'active',latitude:24,longitude:120},owner,noConsent)).status,422);
    a.equal((await review(0,'status',{status:'discussing',note:'只供內部'})).revision,1);
    a.deepEqual(await map(),[]);
    a.equal((await review(0,'status',{status:'paused'})).status,409);
    a.equal((await review(1,'status',{status:'active',latitude:24,longitude:120})).revision,2);
    const data=await map(); a.equal(data.length,1);
    a.doesNotMatch(JSON.stringify(data),/private|只供內部|store-form/);
    a.deepEqual(await map('consignment'),[]);
  });
  await t.test('exact review URL, pause, restore and append-only audit',async ()=>{
    a.equal((await review(2,'verify_consignment_url',{url:'https://example.invalid/elsewhere'})).status,409);
    a.equal((await review(2,'verify_consignment_url',{url:form})).revision,3);
    a.equal((await map('consignment'))[0].offers[0].application_url,form);
    a.equal((await review(3,'status',{status:'paused'})).revision,4);
    a.deepEqual(await map(),[]);
    a.equal((await review(4,'status',{status:'active'})).revision,5);
    a.equal((await map('consignment'))[0].offers[0].application_url,form);
    const logs=(await db.query('select action,actor_id from friendly_alliance.review_log order by id')).rows;
    a.deepEqual(logs.map(x=>x.action),['status','status','verify_consignment_url','status','status']);
    a.ok(logs.every(x=>x.actor_id===owner.staffId));
  });
});
