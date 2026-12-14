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
 await db.exec("update friendly_alliance.social_daily_reservations set local_day=local_day-1, reserved_at=reserved_at-interval '1 day' where platform='facebook'");
 await db.exec("update public.social_publish_attempts set status='published',remote_id='remote2',completed_at=clock_timestamp() where id='ap2'");
 assert.equal(await reserve('p2'),false);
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
 await add('p10','legacy','instagram');await add('p11','legacy','instagram');
 assert.equal(await reserve('p10','instagram'),true);
 assert.equal(await reserve('p11','instagram'),false);
});
