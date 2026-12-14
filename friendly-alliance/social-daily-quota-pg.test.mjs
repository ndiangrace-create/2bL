import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('shared daily quota uses actual scheduler claims, Taipei day, durable reservations and no replay',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table public.tenants(id text primary key);
 insert into public.tenants values ('tuibile'),('other');
 create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
 create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);`);
 const base=new URL('../reviewed-main/supabase/',import.meta.url);
 for(const f of ['ai_social_scheduler.sql','20260819210736_add_threads_social_scheduler.sql','20260820183000_social_scheduler_destinations_references.sql'])await db.exec(await readFile(new URL(f,base),'utf8'));
 await db.exec(await readFile(new URL('social-daily-quota.candidate.sql',import.meta.url),'utf8'));
 await db.exec(`insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by) values('legacy','tuibile','manual','既有','5','owner'),('alliance','tuibile','manual','聯盟','5','owner'),('other','other','manual','其他','5','owner');`);
 const add=async(id,campaign,platform,status='publishing',attemptStatus='processing',tenant='tuibile')=>{
  await db.query("insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,image_prompt,status,platforms) values($1,$2,$3,$4,'a','','','a',$5,$6)",[id,tenant,campaign,Number(id.slice(1)),status,JSON.stringify([platform])]);
  await db.query("insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status) values($1,$2,$3,$4,$1,$5)",['a'+id,tenant,id,platform,attemptStatus]);
 };
 await add('p1','legacy','facebook');await add('p2','alliance','facebook');await add('p3','legacy','facebook');
 await add('p4','legacy','instagram');await add('p5','legacy','threads');
 await add('p6','legacy','facebook','cancelled');await add('p7','legacy','facebook','publishing','unknown');await add('p8','other','facebook','publishing','processing','other');
 await add('p9','legacy','facebook');
 const reserve=async(id,platform='facebook',count=1,tenant='tuibile',attempt='a'+id)=>(await db.query('select public.reserve_social_daily_slot($1,$2,$3,$4,$5) as ok',[tenant,platform,attempt,count,id])).rows[0].ok;
 const role=async(name,fn)=>{await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}};
 await role('anon',()=>assert.rejects(reserve('p1'),/permission denied/));
 await role('authenticated',()=>assert.rejects(reserve('p1'),/permission denied/));
 await role('service_role',()=>assert.rejects(db.query('select * from friendly_alliance.social_daily_reservations'),/permission denied/));
 await role('service_role',async()=>{
  assert.equal(await reserve('p6'),false);assert.equal(await reserve('p7'),false);assert.equal(await reserve('p8','facebook',1,'other'),false);
  assert.equal(await reserve('p1','facebook',2),false);assert.equal(await reserve('p1','facebook',1,'tuibile','ap2'),false);
  assert.equal(await reserve('p1','instagram'),false);assert.equal(await reserve('p99'),false);
  assert.equal(await reserve('p1'),true);assert.equal(await reserve('p1'),false);
  assert.equal(await reserve('p2'),true);assert.equal(await reserve('p3'),false);
  assert.equal(await reserve('p4','instagram'),true);assert.equal(await reserve('p5','threads'),true);
 });
 // Unknown remote results still consume the day's slot.
 await db.exec("update public.social_publish_attempts set status='unknown' where id='ap1'");
 assert.equal(await reserve('p3'),false);
 const rows=(await db.query("select platform,slot,local_day=(reserved_at at time zone 'Asia/Taipei')::date as taipei from friendly_alliance.social_daily_reservations order by platform,slot")).rows;
 assert.deepEqual(rows,[{platform:'facebook',slot:1,taipei:true},{platform:'facebook',slot:2,taipei:true},{platform:'instagram',slot:1,taipei:true},{platform:'threads',slot:1,taipei:true}]);
 // Simulate a reservation on the prior Taipei day without changing the server clock.
 // Unknown/processing attempts and completions on the current day carry forward.
 await db.exec("update friendly_alliance.social_daily_reservations set local_day=local_day-1, reserved_at=reserved_at-interval '1 day' where platform='facebook'; update public.social_publish_attempts set started_at=started_at-interval '1 day' where id in ('ap1','ap2')");
 await db.exec("update public.social_publish_attempts set status='published',remote_id='remote2',completed_at=clock_timestamp() where id='ap2'");
 assert.equal(await reserve('p2'),false);
 assert.equal(await reserve('p3'),false);
 // A fabricated completion earlier than its reservation cannot free a slot.
 await db.exec("update public.social_publish_attempts set completed_at=(select reserved_at-interval '1 second' from friendly_alliance.social_daily_reservations where attempt_id='ap2') where id='ap2'");
 assert.equal(await reserve('p3'),false);
 // A prior reservation confirmed completed yesterday no longer uses today's quota.
 await db.exec("update public.social_publish_attempts set completed_at=clock_timestamp()-interval '1 day' where id='ap2'");
 assert.equal(await reserve('p3'),true);
 assert.equal(await reserve('p9'),false);
 // Unknown prior outcome remains charged until independently reconciled.
 await db.exec("update public.social_publish_attempts set status='published',remote_id='remote1',completed_at=clock_timestamp()-interval '1 day' where id='ap1'");
 assert.equal(await reserve('p9'),true);
 // If an old attempt row is missing, its durable reservation still counts.
 await db.exec("update friendly_alliance.social_daily_reservations set local_day=local_day-1,reserved_at=reserved_at-interval '1 day' where platform='instagram'; delete from public.social_publish_attempts where id='ap4'");
 // A deleted claim cannot be recreated under a new ID, even with one free slot.
 await db.exec("insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status) values('replayed-ap4','tuibile','p4','instagram','replayed-ap4','processing')");
 assert.equal(await reserve('p4','instagram',1,'tuibile','replayed-ap4'),false);
 // Incrementing the attempt count also cannot reopen a reserved post.
 await db.exec("update public.social_publish_attempts set status='processing',remote_id=null,completed_at=null,attempt_count=2 where id='ap5'");
 assert.equal(await reserve('p5','threads',2),false);
 // The restriction is platform-specific, not a ban on legitimate other platforms.
 await db.exec("update public.social_posts set platforms='[\"threads\",\"instagram\"]'::jsonb where id='p5'; insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status) values('ap5-i','tuibile','p5','instagram','ap5-i','processing')");
 assert.equal(await reserve('p5','instagram',1,'tuibile','ap5-i'),true);
 // Move this confirmed reservation to yesterday's unused slot 2 so the
 // earlier missing claim remains the only carry-forward exposure.
 await db.exec("update friendly_alliance.social_daily_reservations set local_day=local_day-1,slot=2,reserved_at=reserved_at-interval '1 day' where attempt_id='ap5-i'; update public.social_publish_attempts set status='published',remote_id='p5-i-confirmed',started_at=started_at-interval '1 day',completed_at=clock_timestamp()-interval '1 day' where id='ap5-i'");
 await add('p10','legacy','instagram');await add('p11','legacy','instagram');
 // A failed prior-day attempt is not proof that the provider did not send.
 await db.exec("update public.social_publish_attempts set status='failed',remote_id=null where id='ap5-i'");
 assert.equal(await reserve('p10','instagram'),false);
 // A whitespace-only remote ID is not confirmation either.
 await db.exec("update public.social_publish_attempts set status='published',remote_id='   ' where id='ap5-i'");
 assert.equal(await reserve('p10','instagram'),false);
 await db.exec("update public.social_publish_attempts set remote_id=chr(9)||chr(10) where id='ap5-i'");
 assert.equal(await reserve('p10','instagram'),false);
 await db.exec("update public.social_publish_attempts set remote_id='p5-i-confirmed' where id='ap5-i'");
 assert.equal(await reserve('p10','instagram'),true);
 assert.equal(await reserve('p11','instagram'),false);
});

test('quota cutover snapshots legacy exposure without reopening old post IDs',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table public.tenants(id text primary key);
 insert into public.tenants values ('tuibile'),('other');
 create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
 create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);`);
 const base=new URL('../reviewed-main/supabase/',import.meta.url);
 for(const f of ['ai_social_scheduler.sql','20260819210736_add_threads_social_scheduler.sql','20260820183000_social_scheduler_destinations_references.sql'])await db.exec(await readFile(new URL(f,base),'utf8'));
 await db.exec(`insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by) values('legacy','tuibile','manual','legacy','5','owner'),('other','other','manual','other','5','owner');`);
 let seq=0;
 const add=async(id,platform,status,count,remote,age,tenant='tuibile')=>{
  await db.query("insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,image_prompt,status,platforms) values($1,$2,$3,$4,'a','','','a','publishing',$5)",[id,tenant,tenant==='other'?'other':'legacy',++seq,JSON.stringify([platform])]);
  await db.query("insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status,attempt_count,remote_id,started_at,completed_at) values($1,$2,$3,$4,$1,$5,$6,$7,clock_timestamp()-($8::int*interval '1 day'),case when $5='processing' then null else clock_timestamp()-($8::int*interval '1 day') end)",['a'+id,tenant,id,platform,status,count,remote,age]);
 };
 await add('today','facebook','published',1,'confirmed',0);
 await add('yesterday','facebook','published',1,'older',1);
 await add('unknown','instagram','unknown',1,null,3);
 await add('failed','instagram','failed',1,null,5);
 await add('retried','threads','published',2,'last-confirmed',7);
 await add('unrelated','facebook','unknown',1,null,0,'other');
 await db.exec(await readFile(new URL('social-daily-quota.candidate.sql',import.meta.url),'utf8'));
 const snapshots=(await db.query("select attempt_id,weight,confirmed_day is not null as confirmed from friendly_alliance.social_legacy_exposure order by attempt_id")).rows;
 assert.deepEqual(snapshots,[
  {attempt_id:'afailed',weight:1,confirmed:false},
  {attempt_id:'aretried',weight:2,confirmed:false},
  {attempt_id:'atoday',weight:1,confirmed:true},
  {attempt_id:'aunknown',weight:1,confirmed:false},
  {attempt_id:'ayesterday',weight:1,confirmed:true}
 ]);
 await add('f1','facebook','processing',1,null,0);
 await add('f2','facebook','processing',1,null,0);
 await add('i1','instagram','processing',1,null,0);
 await add('t1','threads','processing',1,null,0);
 const reserve=async(id,platform,attempt='a'+id)=>(await db.query('select public.reserve_social_daily_slot($1,$2,$3,1,$4) as ok',['tuibile',platform,attempt,id])).rows[0].ok;
 await db.exec("set role service_role");
 try{
  await assert.rejects(db.query("select * from friendly_alliance.social_legacy_exposure"),/permission denied/);
  assert.equal(await reserve('f1','facebook'),true);
  assert.equal(await reserve('f2','facebook'),false);
  assert.equal(await reserve('i1','instagram'),false);
  assert.equal(await reserve('t1','threads'),false);
 }finally{await db.exec("reset role");}
 // Legacy rows are not a live counter: even deletion cannot release exposure.
 await db.exec("delete from public.social_publish_attempts where id in ('atoday','aunknown','ayesterday')");
 assert.equal(await reserve('f2','facebook'),false);
 assert.equal(await reserve('i1','instagram'),false);
 // Simulate next day for confirmed legacy and completed new reservation.
 await db.exec("update friendly_alliance.social_legacy_exposure set confirmed_day=confirmed_day-1 where confirmed_day is not null; update friendly_alliance.social_daily_reservations set local_day=local_day-1,reserved_at=reserved_at-interval '1 day'; update public.social_publish_attempts set status='published',remote_id='new-remote',started_at=started_at-interval '1 day',completed_at=clock_timestamp()-interval '1 day' where id='af1'");
 // Re-creating an old attempt under a fresh ID still cannot replay the old post.
 await db.exec("insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status) values('fresh-old','tuibile','yesterday','facebook','fresh-old','processing')");
 assert.equal(await reserve('yesterday','facebook','fresh-old'),false);
 assert.equal(await reserve('f2','facebook'),true);
 assert.equal(await reserve('i1','instagram'),false);
 assert.equal(await reserve('t1','threads'),false);
});
