import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {projectOwnSession} from './own-session-map.mjs';

test('own-session location sidecar: owner-only, stale revision, tenant isolation, current session and pause',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema friendly_alliance;
 create table public.sessions(id text primary key,tenant_id text,name text,organizer text,venue text,region text,status text,force_cancel boolean,dates_json text,private_note text);
 insert into public.sessions values
 ('SES-one','tuibile','自家市集','兔彼樂','場地一','台中','報名中',false,'["2027-01-09"]','private'),
 ('SES-other','other','另一主辦','其他','場地一','台中','報名中',false,'["2027-01-09"]','private');`);
 await db.exec(await readFile(new URL('own-session-location.candidate.sql',import.meta.url),'utf8'));
 const actor='11111111-1111-4111-8111-111111111111';
 const input={verified:true,verified_venue:'場地一',verified_region:'台中',city:'臺中市',address:'測試地址',latitude:24.1,longitude:120.6};
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 const call=(revision=0,action='verify',change=input,id='SES-one',tenant='tuibile')=>db.query('select public.friendly_own_location_review($1,$2,$3,$4,$5,$6) v',[tenant,actor,id,revision,action,JSON.stringify(change)]).then(r=>r.rows[0].v);
 const read=(id='SES-one')=>db.query('select public.friendly_own_location_read($1,$2) v',['tuibile',id]).then(r=>r.rows[0].v);
 const project=async()=>projectOwnSession({...await read(),now:new Date('2027-01-01T00:00:00Z'),registrationOpen:true});
 for(const name of ['anon','authenticated'])await role(name,async()=>{
  await assert.rejects(call(),/permission denied/);await assert.rejects(read(),/permission denied/);
 });
 const original=(await db.query('select * from public.sessions order by id')).rows;
 await role('service_role',async()=>{
  assert.equal((await read()).location,null);assert.equal(await read('SES-other'),null);
  assert.equal((await call(0,'verify',input,'SES-other')).outcome,'not_found');
  await assert.rejects(call(0,'verify',input,'SES-one','other'),/invalid location review/);
  for(const change of [{verified:false},{verified_venue:'old'},{verified_region:'old'},{latitude:0},{longitude:180},{city:'wrong'},{address:''},{unknown:true}])assert.equal((await call(0,'verify',{...input,...change})).outcome,'missing_requirements');
  assert.deepEqual(await call(),{outcome:'saved',revision:1,enabled:true});
  assert.equal((await call()).outcome,'stale');
  const raw=await read();assert.equal(Object.hasOwn(raw.session,'private_note'),false);assert.equal(Object.hasOwn(raw.location,'reviewed_by'),false);
  assert.equal((await project()).city,'台中市');
  await assert.rejects(db.query('select * from friendly_alliance.own_session_locations'),/permission denied/);
 });
 assert.deepEqual((await db.query('select * from public.sessions order by id')).rows,original);
 // Ordinary session edits (including same-value updates) must not invalidate.
 await db.exec("grant select,update on public.sessions to service_role");
 await role('service_role',async()=>{
  await db.exec("update public.sessions set private_note='edited',venue=venue,status='開放中' where id='SES-one'");
  assert.equal((await read()).location.revision,1);assert.ok(await project());
  await db.exec("update public.sessions set venue='場地二' where id='SES-one'");
  assert.equal((await read()).location.revision,2);assert.equal(await project(),null);
  await db.exec("update public.sessions set venue='場地一' where id='SES-one'");
  assert.equal((await read()).location.revision,3);assert.equal(await project(),null);
  assert.equal((await call(1)).outcome,'stale');
  assert.equal((await call(3)).revision,4);assert.ok(await project());
  await db.exec("update public.sessions set venue='場地二' where id='SES-one'");
 });
 await role('service_role',async()=>{
  assert.equal((await read()).location.enabled,false);assert.equal(await project(),null);
  assert.equal((await call(5)).outcome,'missing_requirements');
  const current={...input,verified_venue:'場地二'};
  assert.equal((await call(5,'verify',current)).revision,6);
  assert.equal((await project()).venue,'場地二');
  assert.equal((await call(5,'pause',{})).outcome,'stale');
  assert.deepEqual(await call(6,'pause',{}),{outcome:'saved',revision:7,enabled:false});
  assert.equal(await project(),null);
  assert.equal((await call(7,'pause',{})).outcome,'invalid_transition');
  // Even paused verification forms are stale after a location round-trip.
  await db.exec("update public.sessions set region='高雄' where id='SES-one'");
  await db.exec("update public.sessions set region='台中' where id='SES-one'");
  assert.equal((await call(7,'verify',current)).outcome,'stale');
  assert.equal((await call(9,'verify',current)).revision,10);
  await db.exec("update public.sessions set force_cancel=true where id='SES-one'");
  assert.equal((await read()).location.revision,11);assert.equal(await project(),null);
  assert.equal((await call(11,'verify',current)).outcome,'missing_requirements');
  await db.exec("update public.sessions set force_cancel=false where id='SES-one'");
  assert.equal(await project(),null);
  assert.equal((await call(11,'verify',current)).revision,12);
  await db.exec("update public.sessions set status='草稿' where id='SES-one'");
  assert.equal((await read()).location.revision,13);assert.equal(await project(),null);
  await db.exec("update public.sessions set status='報名中' where id='SES-one'");
  assert.equal(await project(),null);
  assert.equal((await call(13,'verify',current)).revision,14);
  // Transaction rollback restores both session and sidecar.
  await db.exec("begin; update public.sessions set venue='暫時修改' where id='SES-one'; rollback;");
  assert.equal((await read()).location.revision,14);assert.ok(await project());
  await db.exec("update public.sessions set tenant_id='other' where id='SES-one'");
  assert.equal(await read(),null);
  await db.exec("update public.sessions set tenant_id='tuibile' where id='SES-one'");
  assert.equal((await read()).location.revision,16);assert.equal(await project(),null);
  assert.equal((await call(14,'verify',current)).outcome,'stale');
  assert.equal((await call(16,'verify',current)).revision,17);
  await db.exec("update public.sessions set venue='其他場地' where id='SES-other'");
  assert.equal((await read()).location.revision,17);
 });
 const audit=(await db.query('select action,actor_id,revision from friendly_alliance.own_session_location_log order by revision')).rows;
 assert.deepEqual(audit.map(x=>x.revision),Array.from({length:17},(_,i)=>i+1));
 assert.ok(audit.every(x=>x.action==='invalidate'?x.actor_id===null:x.actor_id===actor));
 await db.exec("delete from public.sessions where id='SES-one'");
 assert.equal((await db.query('select count(*)::int n from friendly_alliance.own_session_locations')).rows[0].n,0);
});
