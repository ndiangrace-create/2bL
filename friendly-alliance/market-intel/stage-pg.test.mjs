import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {stageMarketBatch} from './stage-api.mjs';

test('owner-only market inbox, persistent duplicate protection, and privacy',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role;');
 await db.exec(await readFile(new URL('../schema.candidate.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('inbox.candidate.sql',import.meta.url),'utf8'));
 const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:randomUUID()};
 const e={name:'測試市集',organizer:'測試主辦',city:'臺中市',address:'測試路1號',start_date:'2027-01-09',end_date:'2027-01-10',application_url:'https://example.org/form',evidence:'測試市集 1月9日至10日',status:'active',phone:'private'};
 const body={_tenantId:'tuibile',email:'synthetic',token:'synthetic',source_kind:'ai_summary',thread_month:'2027-01',thread_url:'https://www.facebook.com/groups/example/posts/123/',source_text:e.evidence,events:[e]};
 const role=async (name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 let calls=0;
 const rpc=(_,fn,p)=>role('service_role',async()=>{calls++;a.equal(fn,'friendly_market_stage');return (await db.query('select public.friendly_market_stage($1,$2,$3,$4) result',Object.values(p))).rows[0].result;});
 const stage=(change={},auth=owner)=>stageMarketBatch({env:{},body:{...body,...change},loadFreshAdminAuthorization:async()=>auth,dbRpc:rpc});
 a.equal((await stage({},null)).status,403);
 a.equal((await stage({_tenantId:'other'})).status,403);
 a.equal((await stage({events:[e,{...e,evidence:'not present'}]})).status,422);
 a.equal(calls,0);
 const first=await stage();a.equal(first.ok,true);a.equal(first.rows[0].outcome,'staged');
 const next=await stage({events:[{...e,fee:'999'}]});a.equal(next.rows[0].outcome,'duplicate');a.equal(next.rows[0].id,first.rows[0].id);
 const rows=(await db.query('select * from friendly_alliance.market_event_inbox')).rows;
 a.equal(rows.length,1);a.equal(rows[0].record.status,'pending');a.equal(rows[0].record.fee,'');a.equal(Object.hasOwn(rows[0].record,'phone'),false);
 a.deepEqual(rows[0].issues,['verify_original_comment']);
 for(const name of ['anon','authenticated','service_role'])await role(name,()=>a.rejects(db.query('select * from friendly_alliance.market_event_inbox'),/permission denied/));
 for(const name of ['anon','authenticated'])await role(name,()=>a.rejects(db.query("select public.friendly_market_stage('tuibile',$1,'2027-01',$2)",[owner.staffId,[]]),/permission denied/));
 // A rejected row rolls back an earlier valid row in the same transaction.
 const valid={record:rows[0].record,key:'new-key',issues:[]};
 await role('service_role',()=>a.rejects(db.query("select public.friendly_market_stage('tuibile',$1,'2027-01',$2)",[owner.staffId,[valid,{...valid,key:'bad-key',record:{...valid.record,status:'active'}}]]),/invalid market row/));
 a.equal((await db.query('select count(*)::int n from friendly_alliance.market_event_inbox')).rows[0].n,1);
});
