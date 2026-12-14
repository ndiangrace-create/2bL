-- Candidate only. Do not apply until production schema/roles and historical attempts are verified.
-- One shared limit for all existing scheduler paths, not a separate alliance queue.
-- Count attempts conservatively: unknown/failed remote calls may have succeeded.
-- Cut over at Taipei midnight with all publishers paused and no in-flight attempts,
-- or backfill that day's previously attempted publications before enabling. Never reset slots on retry.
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
 unique(tenant_id,platform,attempt_id,attempt_count)
);
alter table friendly_alliance.social_daily_reservations enable row level security;
revoke all on friendly_alliance.social_daily_reservations from public, anon, authenticated, service_role;
-- Public schema wrapper follows the existing Worker dbRpc/PostgREST pattern.
-- No client-supplied day, no direct client execution, no extra scheduled task.
create function public.reserve_social_daily_slot(p_tenant_id text,p_platform text,p_attempt_id text,p_attempt_count integer,p_post_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare d date; n integer; changed integer; used integer;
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
 if exists(select 1 from friendly_alliance.social_daily_reservations where tenant_id=p_tenant_id and platform=p_platform and attempt_id=p_attempt_id and attempt_count=p_attempt_count) then return false; end if;
 -- Carry forward unresolved reservations and late completions across Taipei midnight.
 -- A prior-day call may have reached the provider today; do not assume midnight
 -- resets its exposure. Missing/mismatched attempts also fail conservatively.
 select count(*) into used
 from friendly_alliance.social_daily_reservations r
 left join public.social_publish_attempts a
  on a.id=r.attempt_id and a.tenant_id=r.tenant_id and a.platform=r.platform
  and a.post_id=r.post_id and a.attempt_count=r.attempt_count
 where r.tenant_id=p_tenant_id and r.platform=p_platform
  and (r.local_day>=d or a.id is null or a.status not in ('published','failed')
       or a.completed_at is null
       or (a.status='published' and coalesce(a.remote_id,'')='')
       or (a.status='failed' and a.remote_id is not null)
       or (a.completed_at at time zone 'Asia/Taipei')::date>=d);
 if used>=2 then return false; end if;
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
