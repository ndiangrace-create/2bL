"""Real PostgreSQL multi-connection test; only the disposable CI service is used."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parent
container = os.environ["QUOTA_TEST_CONTAINER"]
assert re.fullmatch(r"[0-9a-f]{12,64}", container), "Docker service ID required"
base = ["docker", "exec", "-i", "-e", "PGAPPNAME=quota-race", container,
        "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres",
        "-d", "quota_isolated"]

def sql(statement):
    p = subprocess.run(base, input=statement, text=True, capture_output=True, timeout=60)
    if p.returncode:
        raise RuntimeError(p.stderr)
    return p.stdout.strip()

def scalar(statement):
    return sql(statement).splitlines()[-1]

sql("""
create role anon; create role authenticated; create role service_role;
create table public.tenants(id text primary key);
insert into public.tenants values ('tuibile');
create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,
 action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
""")
for name in ("ai_social_scheduler.sql", "20260819210736_add_threads_social_scheduler.sql",
             "20260820183000_social_scheduler_destinations_references.sql"):
    sql((ROOT.parent / "reviewed-main" / "supabase" / name).read_text())
# Real PostgreSQL cutover fixture: one confirmed today and one confirmed yesterday.
sql("""
insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by)
values ('legacy-history','tuibile','manual','history','5','owner');
insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,image_prompt,status,platforms)
values ('old-today','tuibile','legacy-history',1,'a','','','a','published','["threads"]'),
 ('old-yesterday','tuibile','legacy-history',2,'a','','','a','published','["threads"]');
insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status,remote_id,started_at,completed_at)
values ('old-a','tuibile','old-today','threads','old-a','published','remote-a',clock_timestamp(),clock_timestamp()),
 ('old-b','tuibile','old-yesterday','threads','old-b','published','remote-b',clock_timestamp()-interval '1 day',clock_timestamp()-interval '1 day');
""")
sql((ROOT / "social-daily-quota.candidate.sql").read_text())
sql("""
insert into public.social_campaigns(id,tenant_id,source_type,title,requested_mode,created_by)
values ('legacy','tuibile','manual','legacy','5','owner'),('alliance','tuibile','manual','alliance','5','owner');
insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,image_prompt,status,platforms)
select 'p'||n,'tuibile',case when n%2=0 then 'legacy' else 'alliance' end,n,'a','','','a','publishing',
 case when n<=8 then '["facebook"]'::jsonb when n<=10 then '["instagram"]'::jsonb else '["threads"]'::jsonb end
from generate_series(1,16) n;
insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status)
select 'a'||id,'tuibile',id,platforms->>0,'a'||id,'processing' from public.social_posts where campaign_id in ('legacy','alliance');
""")

def reserve_sql(n, platform):
    assert isinstance(n, int) and platform in ("facebook", "instagram", "threads")
    return f"select public.reserve_social_daily_slot('tuibile','{platform}','ap{n}',1,'p{n}');"

def reserve(n, platform):
    return scalar("set role service_role; " + reserve_sql(n, platform))

def race(ids, platform):
    # Observe actual lock contention before releasing a separate holder.
    holder = subprocess.Popen(base, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True, bufsize=1)
    try:
        holder.stdin.write("begin; select pg_advisory_xact_lock(hashtextextended("
                           f"'2bl-social-daily:tuibile:{platform}',0)); select 'locked';\n")
        holder.stdin.flush()
        while True:
            line = holder.stdout.readline()
            if line == "":
                raise RuntimeError("lock holder exited: " + holder.stderr.read())
            if line.strip() == "locked":
                break
        with ThreadPoolExecutor(max_workers=len(ids)) as pool:
            futures = [pool.submit(reserve, n, platform) for n in ids]
            try:
                deadline = time.monotonic() + 25
                while True:
                    waiting = int(scalar("select count(*) from pg_stat_activity "
                                         "where application_name='quota-race' and wait_event_type='Lock' "
                                         "and wait_event='advisory';"))
                    if waiting == len(ids):
                        break
                    if time.monotonic() >= deadline:
                        raise AssertionError(f"only {waiting}/{len(ids)} sessions waited on lock")
                    time.sleep(.2)
            finally:
                holder.stdin.write("commit;\n\\q\n")
                holder.stdin.flush()
            return [f.result(timeout=60) for f in futures]
    finally:
        if holder.poll() is None:
            holder.stdin.close()
            try:
                holder.wait(timeout=5)
            except subprocess.TimeoutExpired:
                holder.kill()
                holder.wait()

assert scalar("begin; set role service_role; " + reserve_sql(1, "facebook") + " rollback;") == "t"
assert scalar("select count(*) from friendly_alliance.social_daily_reservations;") == "0"
day = scalar("select (clock_timestamp() at time zone 'Asia/Taipei')::date;")
results = race(list(range(1,9)), "facebook")
assert results.count("t") == 2 and results.count("f") == 6, results
assert scalar("select count(*) from friendly_alliance.social_daily_reservations where platform='facebook';") == "2"
dupes = race([9]*6, "instagram")
assert dupes.count("t") == 1 and dupes.count("f") == 5, dupes
assert reserve(10, "instagram") == "t"
assert reserve(9, "instagram") == "f"
assert scalar("select (clock_timestamp() at time zone 'Asia/Taipei')::date;") == day, "test crossed midnight"
assert scalar("select count(*) from friendly_alliance.social_daily_reservations where local_day = "
              "(clock_timestamp() at time zone 'Asia/Taipei')::date;") == "4"
# Simulate yesterday's reservations using the same real multi-session lock.
# One outcome remains unknown; the other was verified before Taipei midnight.
winners = [n for n, result in zip(range(1,9), results) if result == "t"]
losers = [n for n, result in zip(range(1,9), results) if result == "f"]
assert len(winners) == 2 and len(losers) == 6
sql("update friendly_alliance.social_daily_reservations "
    "set local_day=local_day-1,reserved_at=reserved_at-interval '1 day' where platform='facebook';")
sql(f"update public.social_publish_attempts set status='unknown' where id='ap{winners[0]}';"
    f"update public.social_publish_attempts set status='published',remote_id='confirmed',"
    f"started_at=started_at-interval '1 day',completed_at=clock_timestamp()-interval '1 day' where id='ap{winners[1]}';")
# Neither a failed result nor a blank remote ID proves a safe prior-day release.
sql(f"update public.social_publish_attempts set status='failed',remote_id=null,"
    f"completed_at=clock_timestamp()-interval '1 day' where id='ap{winners[1]}';")
assert reserve(losers[0], "facebook") == "f"
sql(f"update public.social_publish_attempts set status='published',remote_id='   ' "
    f"where id='ap{winners[1]}';")
assert reserve(losers[0], "facebook") == "f"
sql(f"update public.social_publish_attempts set remote_id='confirmed' where id='ap{winners[1]}';")
# Non-space whitespace and backdated completions are not confirmation.
sql(f"update public.social_publish_attempts set remote_id=chr(9)||chr(10) where id='ap{winners[1]}';")
assert reserve(losers[0], "facebook") == "f"
sql(f"update public.social_publish_attempts set remote_id='confirmed',completed_at=(select reserved_at-interval '1 second' from friendly_alliance.social_daily_reservations where attempt_id='ap{winners[1]}') where id='ap{winners[1]}';")
assert reserve(losers[0], "facebook") == "f"
sql(f"update public.social_publish_attempts set completed_at=clock_timestamp()-interval '1 day' where id='ap{winners[1]}';")
# Attempt count changes must not open another send for the same post.
sql(f"update public.social_publish_attempts set status='processing',remote_id=null,"
    f"completed_at=null,attempt_count=2 where id='ap{winners[0]}';")
assert scalar(f"set role service_role; select public.reserve_social_daily_slot('tuibile','facebook','ap{winners[0]}',2,'p{winners[0]}');") == "f"
# Delete/recreate the unknown claim with a different ID. Its durable reservation
# still counts, and its post identity must remain fenced despite one free slot.
n = winners[0]
sql(f"delete from public.social_publish_attempts where id='ap{n}';"
    f"insert into public.social_publish_attempts(id,tenant_id,post_id,platform,idempotency_key,status) "
    f"values('replay-{n}','tuibile','p{n}','facebook','replay-{n}','processing');")
assert scalar(f"set role service_role; select public.reserve_social_daily_slot('tuibile','facebook','replay-{n}',1,'p{n}');") == "f"
carry = race(losers, "facebook")
assert carry.count("t") == 1 and carry.count("f") == 5, carry
assert scalar("select count(*) from friendly_alliance.social_daily_reservations "
              "where platform='facebook' and local_day=(clock_timestamp() at time zone 'Asia/Taipei')::date;") == "1"
assert scalar("select (clock_timestamp() at time zone 'Asia/Taipei')::date;") == day, "test crossed midnight"
print("PASS: real PostgreSQL simultaneous 8-way shared quota, 6-way replay, rollback, platform isolation and 6-way prior-day carry-forward")

# Even if a legacy source attempt disappears after migration, its captured
# exposure leaves just one slot for six simultaneous Threads claims.
sql("delete from public.social_publish_attempts where id='old-a';")
assert scalar("select count(*) from friendly_alliance.social_legacy_exposure where platform='threads';") == "2"
historical = race(list(range(11,17)), "threads")
assert historical.count("t") == 1 and historical.count("f") == 5, historical
assert scalar("select count(*) from friendly_alliance.social_daily_reservations where platform='threads';") == "1"
assert scalar("select (clock_timestamp() at time zone 'Asia/Taipei')::date;") == day, "test crossed midnight"
print("PASS: real PostgreSQL legacy exposure snapshot and six-way cutover contention")
