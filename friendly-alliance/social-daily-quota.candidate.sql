-- Candidate only. Do not apply until production schema/roles and historical attempts are verified.
-- One shared limit for all existing scheduler paths, not a separate alliance queue.
-- Count attempts conservatively: unknown/failed remote calls may have succeeded.
-- Pause ALL old publishers and drain in-flight requests before applying this transaction.
-- Snapshot legacy attempts before any new reservation. Never reset slots on retry.
begin;
lock table public.social_publish_attempts in share row exclusive mode;
create schema if not exists friendly_alliance;
create table friendly_alliance.social_daily_reservations (
 tenant_id text not null check(tenant_id='tuibile'),
 platform text not null check(platform in ('facebook','instagram','threads')),
 local_day date not null,
 slot smallint not null check(slot in (1,2)),
 attempt_id text not null check(length(attempt_id)>0),
 attempt_count integer not null check(attempt_count>0),
 post_id text not null check(length(post_id)>0),
 reserved_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,platform,local_day,slot),
 unique(tenant_id,platform,attempt_id),
 unique(tenant_id,platform,post_id)
);
alter table friendly_alliance.social_daily_reservations enable row level security;
revoke all on friendly_alliance.social_daily_reservations from public, anon, authenticated, service_role;
-- Durable cutover snapshot: legacy rows predate the reservation protocol.
-- Only a single attempt with a confirmed remote ID and consistent completion
-- time can age out automatically. Old failed/unknown/multiple attempts need
-- explicit reconciliation; the old publisher did not guarantee no remote send.
-- Never fabricate slot IDs or delete legacy attempt history.
create table friendly_alliance.social_legacy_exposure (
 tenant_id text not null check(tenant_id='tuibile'),
 platform text not null check(platform in ('facebook','instagram','threads')),
 attempt_id text not null,
 post_id text not null,
 weight smallint not null check(weight in (1,2)),
 confirmed_day date,
 primary key(tenant_id,platform,attempt_id),
 unique(tenant_id,platform,post_id)
);
alter table friendly_alliance.social_legacy_exposure enable row level security;
revoke all on friendly_alliance.social_legacy_exposure from public,anon,authenticated,service_role;
insert into friendly_alliance.social_legacy_exposure(tenant_id,platform,attempt_id,post_id,weight,confirmed_day)
select tenant_id,platform,id,post_id,
 case when attempt_count=1 then 1 else 2 end,
 case when attempt_count=1 and status='published' and coalesce(remote_id,'') ~ '[^[:space:]]'
 and completed_at>=started_at and completed_at<=clock_timestamp()
 then (completed_at at time zone 'Asia/Taipei')::date else null end
from public.social_publish_attempts where tenant_id='tuibile';
-- Public schema wrapper follows the existing Worker dbRpc/PostgREST pattern.
-- No client-supplied day, no direct client execution, no extra scheduled task.
create function public.reserve_social_daily_slot(p_tenant_id text,p_platform text,p_attempt_id text,p_attempt_count integer,p_post_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare d date; n integer; changed integer; used bigint; legacy_used bigint;
begin
 if p_tenant_id is distinct from 'tuibile' or p_platform is null or p_platform not in ('facebook','instagram','threads') or coalesce(length(p_attempt_id),0)=0 or coalesce(length(p_post_id),0)=0 or coalesce(p_attempt_count,0)<1 then return false; end if;
 -- Lock per tenant/platform, including across midnight, and use DB clock after lock.
 perform pg_advisory_xact_lock(hashtextextended('2bl-social-daily:'||p_tenant_id||':'||p_platform,0));
 -- Reserve only for a real claimed attempt and its current publishing post.
 -- A stale/mismatched attempt cannot consume the shared daily budget.
 if not exists(
  select 1 from public.social_posts p join public.social_publish_attempts a
    on a.post_id=p.id and a.tenant_id=p.tenant_id
  where p.id=p_post_id and p.tenant_id=p_tenant_id and p.status='publishing'
    and p.platforms ? p_platform
    and a.id=p_attempt_id and a.platform=p_platform and a.attempt_count=p_attempt_count
    and a.status='processing' and a.remote_id is null
 ) then return false; end if;
 d := (clock_timestamp() at time zone 'Asia/Taipei')::date;
 -- Reservation is a permanent send fence, not just a daily counter. A new
 -- attempt ID/count after deletion or retry must never reopen the same post.
 if exists(select 1 from friendly_alliance.social_daily_reservations
  where tenant_id=p_tenant_id and platform=p_platform
  and (attempt_id=p_attempt_id or post_id=p_post_id)) then return false; end if;
 -- An old post/attempt cannot regain a fresh slot even if its source row
 -- was deleted or replaced. Legacy exposure remains immutable until reconciliation.
 if exists(select 1 from friendly_alliance.social_legacy_exposure
  where tenant_id=p_tenant_id and platform=p_platform
  and (attempt_id=p_attempt_id or post_id=p_post_id)) then return false; end if;
 select coalesce(sum(weight),0) into legacy_used from friendly_alliance.social_legacy_exposure
  where tenant_id=p_tenant_id and platform=p_platform
  and (confirmed_day is null or confirmed_day>=d);
 -- Carry forward unresolved reservations and late completions across Taipei midnight.
 -- A prior-day call may have reached the provider today; do not assume midnight
 -- resets its exposure. A failed label alone is not proof of no remote send.
 -- Only a confirmed publication with a nonblank remote ID and a completion
 -- no earlier than its start and durable reservation can age out.
 -- Missing/mismatched attempts also fail conservatively.
 select count(*) into used
 from friendly_alliance.social_daily_reservations r
 left join public.social_publish_attempts a
  on a.id=r.attempt_id and a.tenant_id=r.tenant_id and a.platform=r.platform
  and a.post_id=r.post_id and a.attempt_count=r.attempt_count
 where r.tenant_id=p_tenant_id and r.platform=p_platform
  and (r.local_day>=d or a.id is null or a.status is distinct from 'published'
       or a.started_at is null or a.completed_at is null
       or a.completed_at<a.started_at or a.completed_at<r.reserved_at
       or coalesce(a.remote_id,'') !~ '[^[:space:]]'
       or (a.completed_at at time zone 'Asia/Taipei')::date>=d);
 if used+legacy_used>=2 then return false; end if;
 for n in 1..2 loop
  insert into friendly_alliance.social_daily_reservations(tenant_id,platform,local_day,slot,attempt_id,attempt_count,post_id)
  values(p_tenant_id,p_platform,d,n,p_attempt_id,p_attempt_count,p_post_id) on conflict do nothing;
  get diagnostics changed = row_count;
  if changed=1 then return true; end if;
 end loop;
 return false;
end;
$$;
revoke all on function public.reserve_social_daily_slot(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.reserve_social_daily_slot(text,text,text,integer,text) to service_role;
commit;
