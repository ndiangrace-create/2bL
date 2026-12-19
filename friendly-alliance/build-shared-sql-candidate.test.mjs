import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {buildSharedSqlCandidate} from './build-shared-sql-candidate.mjs';
const root=new URL('../reviewed-main/supabase/',import.meta.url);
const sql=await buildSharedSqlCandidate();
const init=async db=>{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table public.tenants(id text primary key);
 insert into public.tenants values ('tuibile');
 create table public.sessions(id text primary key,tenant_id text,name text,organizer text,venue text,region text,status text,force_cancel boolean,dates_json text,private_note text);
 create table public.staff(id text primary key);
 create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
 create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);`);
 for(const f of ['ai_social_scheduler.sql','20260819210736_add_threads_social_scheduler.sql','20260820183000_social_scheduler_destinations_references.sql'])await db.exec(await readFile(new URL(f,root),'utf8'));
 for(const f of ['friendly-store-intake.atomic.sql','venue-photo-link.atomic.sql'])await db.exec(await readFile(new URL('releases/'+f,import.meta.url),'utf8'));
 await db.exec(`insert into public.sessions(id) values ('old-booking-session');
 insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,review_revision) values('11111111-1111-4111-8111-111111111111','tuibile','manual','Existing store','台中市','Address',24,120,'existing','active',true,1);
 insert into friendly_alliance.contacts(store_id,venue_photo_url,internal_notes) values('11111111-1111-4111-8111-111111111111','https://example.org/photo','private note');
 insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by) values('old','tuibile','manual','Old campaign','5','owner');`);
};
const value=async(db,q)=>(await db.query(q)).rows[0].v;
const retained=async db=>{
 assert.equal(await value(db,"select count(*)::int v from public.sessions where id='old-booking-session'"),1);
 assert.equal(await value(db,"select venue_photo_url v from friendly_alliance.contacts"),'https://example.org/photo');
 assert.equal(await value(db,"select internal_notes v from friendly_alliance.contacts"),'private note');
 assert.equal(await value(db,"select count(*)::int v from public.social_campaigns where id='old'"),1);
};
test('atomic additive candidate on exact intake and venue release SQL retains existing records and isolates RPC grants',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);
 assert.equal(sql.match(/^begin;$/gm).length,1);assert.equal(sql.match(/^commit;$/gm).length,1);
 await db.exec(sql);await retained(db);
 for(const name of ['friendly_stores_public_city_page','friendly_photos_public_store_order'])
  assert.equal(await value(db,"select to_regclass('friendly_alliance."+name+"') is not null v"),true,name);
 const result=await value(db,"select public.friendly_social_source('11111111-1111-4111-8111-111111111111') v");
 assert.equal(result.name,'Existing store');assert.ok(!JSON.stringify(result).includes('private note'));
 assert.equal(await value(db,"select to_regclass('friendly_alliance.market_event_inbox') is not null v"),true);
 for(const fn of ['public.friendly_market_public(date,date,boolean,uuid,integer)','public.friendly_public_photo(uuid)','public.friendly_social_source(uuid)','public.authorize_social_publish(text,text,text,text,text,integer,jsonb,text)','public.friendly_own_location_read(text,text)','public.friendly_own_location_review(text,uuid,text,integer,text,jsonb)','public.friendly_own_location_page(text,text,integer)']){
  assert.equal(await value(db,"select has_function_privilege('service_role','"+fn+"','EXECUTE') v"),true);
  for(const role of ['anon','authenticated'])assert.equal(await value(db,"select has_function_privilege('"+role+"','"+fn+"','EXECUTE') v"),false);
 }
 assert.equal(await value(db,"select has_function_privilege('service_role','public.reserve_social_daily_slot(text,text,text,integer,text)','EXECUTE') v"),false);
 await assert.rejects(db.exec(sql),/Existing upgrade requires reconciliation/);await db.exec('rollback');await retained(db);
});
test('late SQL conflict rolls back earlier new modules without deleting baseline data',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);
 await db.exec("create function public.authorize_social_publish(text,text,text,text,text,integer,jsonb,text) returns boolean language sql as 'select false'");
 await assert.rejects(db.exec(sql),/already exists/);await db.exec('rollback');
 await retained(db);
 assert.equal(await value(db,"select to_regclass('friendly_alliance.market_event_inbox') is null v"),true);
 assert.equal(await value(db,"select to_regclass('friendly_alliance.social_daily_reservations') is null v"),true);
 assert.equal(await value(db,"select to_regprocedure('public.friendly_public_photo(uuid)') is null v"),true);
 assert.equal(await value(db,"select count(*)::int v from information_schema.columns where table_schema='public' and table_name='social_campaigns' and column_name='friendly_store_id'"),0);
});

test('bound store draft transaction creates one unscheduled post, is retry-safe and does not touch legacy data',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);await db.exec(sql);
 const id='11111111-1111-4111-8111-111111111111';
 await db.query("insert into friendly_alliance.offers(store_id,kind) values($1,'rental')",[id]);
 const source=await value(db,"select public.friendly_social_source('"+id+"') v");
 const actor='22222222-2222-4222-8222-222222222222',title='全台友善店家｜Existing store',body='合作方式：格位出租';
 const args=[id,1,source,title,body,null,actor,'owner@example.invalid'];
 const call=async(a=args)=>(await db.query("select public.friendly_create_social_draft($1,$2,$3,$4,$5,$6,$7,$8) v",a)).rows[0].v;
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 await role('anon',()=>assert.rejects(call(),/permission denied/));
 await role('authenticated',()=>assert.rejects(call(),/permission denied/));
 assert.equal((await role('service_role',()=>call([id,2,source,title,body,null,actor,args[7]]))).outcome,'stale');
 const made=await role('service_role',()=>call());assert.equal(made.outcome,'created');
 assert.equal((await role('service_role',()=>call())).campaignId,made.campaignId);
 assert.equal((await role('service_role',()=>call())).outcome,'existing');
 const changed=[...args];changed[4]='changed';
 assert.equal((await role('service_role',()=>call(changed))).outcome,'conflict');
 const p=(await db.query("select status,scheduled_at,platforms,revision,facebook_text from public.social_posts where id=$1",[made.postId])).rows[0];
 assert.deepEqual(p,{status:'draft',scheduled_at:null,platforms:[],revision:1,facebook_text:body});
 assert.equal(await value(db,"select count(*)::int v from public.social_publish_attempts"),0);
 assert.equal(await value(db,"select count(*)::int v from public.audit_logs where action='friendly_create_social_draft'"),1);
 assert.equal(await value(db,"select count(*)::int v from friendly_alliance.social_approvals"),0);
 assert.equal(await value(db,"select count(*)::int v from public.social_campaigns"),2);
 await db.query("update friendly_alliance.stores set status='paused' where id=$1",[id]);
 assert.equal((await role('service_role',()=>call())).outcome,'stale');
 await retained(db);
});

test('location migration participates in the same atomic package; final RPC collision rolls all modules back',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);
 await db.exec("create function public.friendly_own_location_page(text,text,integer) returns jsonb language sql as 'select null::jsonb'");
 await assert.rejects(db.exec(sql),/already exists/);await db.exec('rollback');await retained(db);
 for(const table of ['market_event_inbox','social_daily_reservations','own_session_locations','own_session_location_log'])
  assert.equal(await value(db,"select to_regclass('friendly_alliance."+table+"') is null v"),true,table);
 assert.equal(await value(db,"select count(*)::int v from pg_trigger where tgname='friendly_own_location_invalidate'"),0);
 assert.equal(await value(db,"select to_regprocedure('public.friendly_own_location_read(text,text)') is null v"),true);
});

test('external consignment correction is revision-locked, private and requires fresh verification',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);await db.exec(sql);
 const id='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
 const old='https://example.invalid/old',next='https://example.invalid/new';
 await db.query("insert into friendly_alliance.offers(store_id,kind,application_url,application_verified_url,application_verified_at) values($1,'consignment',$2,$2,now())",[id,old]);
 const correct=async(rev,url,note='fixture correction')=>(await db.query("select public.friendly_correct_store_consignment('tuibile',$1,$2,$3,$4) v",[actor,id,rev,{url,note}])).rows[0].v;
 const review=async(rev,action,change)=>(await db.query("select public.friendly_review_store('tuibile',$1,$2,$3,$4,$5) v",[actor,id,rev,action,change])).rows[0].v;
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 for(const r of ['anon','authenticated'])await role(r,()=>assert.rejects(correct(1,next),/permission denied/));
 assert.equal((await role('service_role',()=>correct(1,next))).outcome,'invalid_transition');
 assert.equal((await review(1,'status',{status:'paused'})).revision,2);
 assert.equal((await correct(1,next)).outcome,'stale');
 await assert.rejects(correct(2,'https://user@example.invalid'),/invalid correction/);
 await assert.rejects(correct(2,next,''),/invalid correction/);
 await assert.rejects(correct(2,old),/unchanged URL/);
 assert.equal((await role('service_role',()=>correct(2,next))).revision,3);
 const row=async()=>(await db.query('select application_url,application_verified_url,application_verified_at from friendly_alliance.offers where store_id=$1',[id])).rows[0];
 assert.deepEqual(await row(),{application_url:next,application_verified_url:null,application_verified_at:null});
 assert.equal((await review(3,'verify_consignment_url',{url:old})).outcome,'link_changed');
 assert.equal((await review(3,'status',{status:'active'})).revision,4);
 const map=async()=>(await db.query("select public.friendly_map_page('','','','','existing',null,10) v")).rows[0].v;
 assert.ok(!JSON.stringify(await map()).includes(next),'unverified URL must stay private even after approval');
 assert.equal((await review(4,'status',{status:'paused'})).revision,5);
 assert.equal((await correct(5,old)).revision,6);
 assert.deepEqual(await row(),{application_url:old,application_verified_url:null,application_verified_at:null});
 assert.equal((await review(6,'verify_consignment_url',{url:old})).revision,7);
 assert.equal((await review(7,'status',{status:'active'})).revision,8);
 assert.ok(JSON.stringify(await map()).includes(old));
 assert.equal(await value(db,"select count(*)::int v from friendly_alliance.review_log where action='correct_consignment_url'"),2);
 await retained(db);
});

test('public profile correction retains identity, private data and offers and requires new approval',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);await db.exec(sql);
 const id='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
 const profile={name:'Corrected store',city:'臺中市',address:'Corrected address',hours:'11:00–19:00',store_type:'Design shop',description:'Public description',website:'https://example.invalid/shop',categories:['紙品','手作'],note:'private correction note'};
 const edit=async(rev,change=profile)=>(await db.query("select public.friendly_correct_store_profile('tuibile',$1,$2,$3,$4) v",[actor,id,rev,change])).rows[0].v;
 const review=async(rev,action,change)=>(await db.query("select public.friendly_review_store('tuibile',$1,$2,$3,$4,$5) v",[actor,id,rev,action,change])).rows[0].v;
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 for(const r of ['anon','authenticated'])await role(r,()=>assert.rejects(edit(1),/permission denied/));
 assert.equal((await role('service_role',()=>edit(1))).outcome,'invalid_transition');
 await db.query("insert into friendly_alliance.offers(store_id,kind,application_url,application_verified_url,application_verified_at) values($1,'consignment','https://example.invalid/form','https://example.invalid/form',now())",[id]);
 await db.exec("insert into friendly_alliance.stores(tenant_id,source,name,city,address,slug) values('tuibile','manual','Other store','臺中市','Other address','other')");
 assert.equal((await review(1,'status',{status:'paused'})).revision,2);
 assert.equal((await edit(1)).outcome,'stale');
 assert.equal((await edit(2,{...profile,name:'Other store',address:'Other address'})).outcome,'duplicate');
 await assert.rejects(edit(2,{...profile,website:'https://user@example.invalid'}),/invalid profile website/);
 await assert.rejects(edit(2,{...profile,phone:'private'}),/invalid profile correction/);
 await assert.rejects(edit(2,{...profile,note:''}),/documented correction/);
 assert.equal((await role('service_role',()=>edit(2))).revision,3);
 const row=(await db.query('select name,address,hours,slug,latitude,longitude,public_consent,status from friendly_alliance.stores where id=$1',[id])).rows[0];
 assert.deepEqual(row,{name:profile.name,address:profile.address,hours:profile.hours,slug:'existing',latitude:null,longitude:null,public_consent:false,status:'paused'});
 assert.equal((await review(3,'status',{status:'active',latitude:24.1,longitude:120.6})).outcome,'missing_public_requirements');
 assert.equal((await review(3,'public_consent',{consent:true,note:'renewed consent'})).revision,4);
 assert.equal((await review(4,'status',{status:'active',latitude:24.1,longitude:120.6})).revision,5);
 const map=(await db.query("select public.friendly_map_page('','','','','existing',null,10) v")).rows[0].v;
 const serialized=JSON.stringify(map);
 assert.match(serialized,/Corrected address/);assert.match(serialized,/11:00–19:00/);assert.match(serialized,/example.invalid\/form/);
 assert.doesNotMatch(serialized,/private correction note|private note/);
 assert.equal(await value(db,"select count(*)::int v from friendly_alliance.review_log where action='correct_profile'"),1);
 await retained(db);
});

test('offer correction is revision-locked and consent-gated, preserving verified links',async t=>{
 const db=new PGlite();t.after(()=>db.close());await init(db);await db.exec(sql);
 const id='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
 await db.query("insert into friendly_alliance.offers(store_id,kind,application_url,application_verified_url,application_verified_at) values($1,'consignment','https://example.invalid/form','https://example.invalid/form',now())",[id]);
 const change={kind:'rental',private_terms:'SECRET OFFER',public_terms:'public terms',benefit:'discount',benefit_start:'2027-01-01',benefit_end:'2027-03-01',once_per_brand:true,note:'private offer audit'};
 const edit=async(rev,c=change)=>(await db.query("select public.friendly_correct_store_offer('tuibile',$1,$2,$3,$4) v",[actor,id,rev,c])).rows[0].v;
 const review=async(rev,action,c)=>(await db.query("select public.friendly_review_store('tuibile',$1,$2,$3,$4,$5) v",[actor,id,rev,action,c])).rows[0].v;
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 for(const r of ['anon','authenticated'])await role(r,()=>assert.rejects(edit(1),/permission denied/));
 assert.equal((await role('service_role',()=>edit(1))).outcome,'invalid_transition');
 assert.equal((await review(1,'status',{status:'paused'})).revision,2);
 assert.equal((await edit(1)).outcome,'stale');
 await assert.rejects(edit(2,{...change,benefit_end:'2026-12-31'}),/invalid benefit period/);
 await assert.rejects(edit(2,{...change,benefit_start:'2027-02-30'}),/invalid benefit date/);
 await assert.rejects(edit(2,{...change,application_url:'https://example.invalid/other'}),/invalid offer correction/);
 assert.equal((await role('service_role',()=>edit(2))).revision,3);
 assert.equal((await review(3,'status',{status:'active'})).outcome,'missing_public_requirements');
 assert.equal((await review(3,'public_consent',{consent:true,note:'renewed'})).revision,4);
 assert.equal((await review(4,'status',{status:'active'})).revision,5);
 const map=JSON.stringify(await value(db,"select public.friendly_map_page('','','','','existing',null,10) v"));
 assert.match(map,/public terms/);assert.match(map,/discount/);assert.ok(map.includes('https://example.invalid/form'));
 assert.doesNotMatch(map,/SECRET OFFER|private offer audit/);
 assert.equal(await value(db,"select once_per_brand v from friendly_alliance.offers where kind='rental'"),true);
 assert.equal(await value(db,"select count(*)::int v from friendly_alliance.review_log where action='correct_offer'"),1);
 await retained(db);
});
