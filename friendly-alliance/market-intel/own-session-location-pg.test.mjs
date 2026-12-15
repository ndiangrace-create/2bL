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
 await db.exec("update public.sessions set venue='場地二' where id='SES-one'");
 await role('service_role',async()=>{
  assert.equal((await read()).location.enabled,false);assert.equal(await project(),null);
  assert.equal((await call(1)).outcome,'missing_requirements');
  assert.equal((await call(1,'verify',{...input,verified_venue:'場地二'})).revision,2);
  assert.equal((await project()).venue,'場地二');
  assert.equal((await call(1,'pause',{})).outcome,'stale');
  assert.deepEqual(await call(2,'pause',{}),{outcome:'saved',revision:3,enabled:false});
  assert.equal(await project(),null);
  assert.equal((await call(3,'pause',{})).outcome,'invalid_transition');
  assert.equal((await call(3,'verify',{...input,verified_venue:'場地二'})).revision,4);
 });
 await db.exec("update public.sessions set force_cancel=true where id='SES-one'");
 await role('service_role',async()=>{
  assert.equal(await project(),null);
  assert.equal((await call(4,'verify',{...input,verified_venue:'場地二'})).outcome,'missing_requirements');
  assert.equal((await call(4,'pause',{})).revision,5);
 });
 assert.equal((await db.query('select count(*)::int n from friendly_alliance.own_session_location_log')).rows[0].n,5);
 await db.exec("delete from public.sessions where id='SES-one'");
 assert.equal((await db.query('select count(*)::int n from friendly_alliance.own_session_locations')).rows[0].n,0);
});
