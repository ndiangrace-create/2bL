import test from 'node:test';
import assert from 'node:assert/strict';
import {mapQuery,readFriendlyMap,friendlyMapHandler} from './public-map-api.mjs';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const row=n=>({id:id(n),tenant_id:'tuibile',slug:'shop-'+n,name:'測試店',city:'臺中市',address:'測試地址',latitude:24.1,longitude:120.6,status:'active',public_consent:true,contacts:{phone:'private'},offers:[{kind:'consignment',application_url:'https://example.com/form',private_terms:'private',benefit:'100',benefit_end:'2027-01-01'}],photos:[{object_path:'private/path',public_consent:true,public_url:'https://evil.example/a'}]});
const query={_tenantId:'tuibile'};
const read=(rows,p={},extra={})=>readFriendlyMap({env:{},p:{...query,...p},dbRpc:async()=>rows,now:new Date('2027-01-01T16:01:00Z'),...extra});
test('22 city options and normalized Taipei day',async()=>{assert.equal(mapQuery({...query,city:'臺中市'}).rpc.p_city,'台中市');const r=await read([row(1)]);assert.equal(r.stores[0].offers[0].benefit,null);assert.equal(r.stores[0].offers[0].application_url,'https://example.com/form');});
test('invalid inputs do not call DB',async()=>{let calls=0;for(const p of [{_tenantId:'other'},{city:'x'},{limit:101},{after:'bad'},{kind:'constructor'},{q:['x']},{slug:'x',city:'台中市'}])assert.equal((await read([],p,{dbRpc:async()=>{calls++;return [];}})).status,400);assert.equal(calls,0);});
test('RPC filters and cursor limit',async()=>{let args;const r=await read([],{city:'臺中市',kind:'consignment',category:'手作',q:'測試',limit:'1'},{dbRpc:async(env,fn,p)=>{args=[fn,p];return [row(1),row(2)];}});assert.equal(args[0],'friendly_map_page');assert.deepEqual(args[1],{p_city:'台中市',p_kind:'consignment',p_category:'手作',p_query:'測試',p_slug:'',p_after:null,p_limit:2});assert.equal(r.next_cursor,id(1));assert.equal(r.stores.length,1);});
test('no private fields or applicant image URL',async()=>{const r=await read([row(1)]);const s=JSON.stringify(r);assert.equal(s.includes('private'),false);assert.equal(s.includes('evil.example'),false);assert.deepEqual(r.stores[0].photos,[]);});
test('only trusted consented photo resolver',async()=>{const r=await read([{...row(1),photos:[...row(1).photos,{object_path:'withdrawn',public_consent:false}]}],{},{resolvePhoto:(path,store,tenant)=>{assert.equal(path,'private/path');assert.equal(store,id(1));assert.equal(tenant,'tuibile');return 'https://2b-love.com/photo/1';}});assert.deepEqual(r.stores[0].photos,['https://2b-love.com/photo/1']);});
test('bad tenant, withdrawn store, duplicate and bad cursor fail closed',async()=>{for(const rows of [[{...row(1),tenant_id:'other'}],[{...row(1),status:'paused'}],[row(1),row(1)],[row(2),row(1)]])assert.equal((await read(rows)).status,503);assert.equal((await read([row(1)],{after:id(1)})).status,503);});
test('detail route returns 404 or unique exact slug',async()=>{assert.equal((await read([],{slug:'shop-1'})).status,404);assert.equal((await read([row(1)],{slug:'shop-2'})).status,503);assert.equal((await read([row(1)],{slug:'shop-1'})).stores.length,1);});
test('DB errors redacted, Worker handler follows status',async()=>{const r=await friendlyMapHandler({},query,{dbRpc:async()=>{throw Error('secret');},jsonOk:x=>x,jsonErr:(error,status)=>({error,status})});assert.equal(r.status,503);assert.equal(r.error.includes('secret'),false);});

import {mapResult} from './site/public-map-client.mjs';
test('shop client validates every ID and exact next cursor, including terminal pages',async()=>{
 const rows=(await read([row(1),row(2),row(3)])).stores;
 const page=(stores,next_cursor=null)=>({ok:true,stores,next_cursor});
 assert.equal(mapResult(page(rows.slice(1),id(3)),id(1)).after,id(3));
 assert.equal(mapResult(page(rows.slice(1)),id(1)).shops.length,2);
 for(const bad of [page([rows[0],rows[1]]),page([rows[2],rows[1]]),page([rows[1],rows[1]]),page([rows[1]],id(3)),page([],id(2)),page([rows[1]],id(1)),page([rows[1]],'')])assert.throws(()=>mapResult(bad,id(1)));
 assert.throws(()=>mapResult(page(rows),'bad'));
});
