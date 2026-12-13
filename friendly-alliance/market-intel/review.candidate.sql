-- Candidate: owner-reviewed external market information; no booking data touched.
begin;
alter table friendly_alliance.market_event_inbox
 add column review_status text not null default 'pending' check(review_status in ('pending','active','paused','rejected')),
 add column revision integer not null default 0 check(revision>=0),
 add column public_snapshot jsonb,
 add column public_start date,
 add column public_end date,
 add column reviewed_at timestamptz,
 add column reviewed_by uuid,
 add constraint market_active_snapshot check(review_status<>'active' or
 (public_snapshot is not null and public_start is not null and public_end is not null and public_end>=public_start));
create index market_public_window on friendly_alliance.market_event_inbox(tenant_id,public_start,public_end,id) where review_status='active';
create table friendly_alliance.market_review_log (
 id bigint generated always as identity primary key,
 inbox_id uuid not null references friendly_alliance.market_event_inbox(id),
 actor_id uuid not null,
 prior_status text not null,
 next_status text not null,
 revision integer not null,
 created_at timestamptz not null default now(),
 unique(inbox_id,revision)
);
alter table friendly_alliance.market_review_log enable row level security;
revoke all on table friendly_alliance.market_review_log from public,anon,authenticated,service_role;

create function public.friendly_market_review(p_tenant text,p_actor uuid,p_id uuid,p_revision integer,p_action text,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare r friendly_alliance.market_event_inbox%rowtype; rec jsonb; next_status text; snap jsonb;
 d1 date; d2 date; dl date; lat double precision; lon double precision;
 today date:=(now() at time zone 'Asia/Taipei')::date;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_id is null or p_revision is null or p_revision<0
 or p_revision>=2147483647 or p_action is null or p_action not in ('approve','pause','reject')
 or jsonb_typeof(p_change) is distinct from 'object' then
  raise exception using errcode='22023',message='invalid market review';
 end if;
 select * into r from friendly_alliance.market_event_inbox where tenant_id=p_tenant and id=p_id for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if r.revision<>p_revision then return jsonb_build_object('outcome','stale'); end if;
 rec:=r.record;
 if p_action='approve' then
  if r.review_status not in ('pending','paused') then return jsonb_build_object('outcome','invalid_transition'); end if;
  if p_change->'public_consent' is distinct from 'true'::jsonb
   or p_change->'source_verified' is distinct from 'true'::jsonb
   or p_change->'location_verified' is distinct from 'true'::jsonb
   or p_change->>'application_verified_url' is distinct from rec->>'application_url'
   or p_change->>'source_verified_url' is distinct from rec->>'source_url'
   or p_change->>'verified_start_date' is distinct from rec->>'start_date'
   or p_change->>'verified_end_date' is distinct from rec->>'end_date'
   or p_change->>'verified_address' is distinct from rec->>'address'
   or p_change->>'verified_city' is distinct from rec->>'city'
   or p_change->>'recruitment_status' is null or p_change->>'recruitment_status' not in ('open','closed','unknown')
   or jsonb_typeof(p_change->'latitude') is distinct from 'number'
   or jsonb_typeof(p_change->'longitude') is distinct from 'number'
   or coalesce(rec->>'source_url','') !~ '^https://(www[.]|m[.])?facebook[.]com/groups/[^/]+/(posts|permalink)/[^/?#]+/?([?#].*)?$'
   or coalesce(rec->>'application_url','') !~ '^https://[^[:space:]/?#@]+([/?#].*)?$'
   or coalesce(rec->>'start_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or coalesce(rec->>'end_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or coalesce(rec->>'city','') not in ('台北市','新北市','基隆市','桃園市','新竹市','新竹縣','苗栗縣','台中市','彰化縣','南投縣','雲林縣','嘉義市','嘉義縣','台南市','高雄市','屏東縣','宜蘭縣','花蓮縣','台東縣','澎湖縣','金門縣','連江縣')
   or coalesce(length(rec->>'name'),0) not between 1 and 160
   or coalesce(length(rec->>'organizer'),0) not between 1 and 120
   or coalesce(length(rec->>'address'),0) not between 1 and 240
   or jsonb_typeof(rec->'categories') is distinct from 'array'
   then return jsonb_build_object('outcome','missing_public_requirements'); end if;
  begin
   d1:=(rec->>'start_date')::date; d2:=(rec->>'end_date')::date;
   dl:=nullif(rec->>'deadline','')::date;
   lat:=(p_change->>'latitude')::double precision; lon:=(p_change->>'longitude')::double precision;
  exception when data_exception then return jsonb_build_object('outcome','missing_public_requirements');
  end;
  if d1<date '2000-01-01' or d2>date '2099-12-31' or d2<d1 or d2<today
   or dl>d2 or lat not between 20 and 27 or lon not between 117 and 125
   or (p_change->>'recruitment_status'='open' and (dl is null or dl<today))
   then return jsonb_build_object('outcome','missing_public_requirements'); end if;
  next_status:='active';
  -- Explicit allowlist: evidence, issues, reviewer and internal metadata never appear.
  snap:=jsonb_build_object('id',r.id,'resource_type','market_event','origin','external_facebook',
   'name',rec->>'name','organizer',rec->>'organizer','city',rec->>'city','address',rec->>'address',
   'start_date',d1,'end_date',d2,'deadline',dl,'latitude',lat,'longitude',lon,
   'application_url',rec->>'application_url','source_url',rec->>'source_url',
   'categories',rec->'categories','fee',coalesce(rec->>'fee',''),
   'recruitment_status',p_change->>'recruitment_status');
 else
  if (p_action='pause' and r.review_status<>'active') or (p_action='reject' and r.review_status not in ('pending','paused'))
   then return jsonb_build_object('outcome','invalid_transition'); end if;
  next_status:=case when p_action='pause' then 'paused' else 'rejected' end;
 end if;
 update friendly_alliance.market_event_inbox set review_status=next_status,revision=r.revision+1,
   public_snapshot=snap,public_start=d1,public_end=d2,reviewed_at=now(),reviewed_by=p_actor
   where id=r.id;
 insert into friendly_alliance.market_review_log(inbox_id,actor_id,prior_status,next_status,revision)
 values(r.id,p_actor,r.review_status,next_status,r.revision+1);
 return jsonb_build_object('outcome','saved','status',next_status,'revision',r.revision+1);
end; $$;
revoke all on function public.friendly_market_review(text,uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_market_review(text,uuid,uuid,integer,text,jsonb) to service_role;

-- Only the existing authenticated owner adapter calls this private listing.
create function public.friendly_market_inbox(p_tenant text,p_status text,p_after uuid,p_limit integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_status is null or p_status not in ('pending','active','paused','rejected')
 or p_limit is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='invalid inbox query'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.id) from
 (select id,record,issues,thread_month,review_status,revision,created_at,public_snapshot
  from friendly_alliance.market_event_inbox where tenant_id=p_tenant and review_status=p_status
  and (p_after is null or id>p_after) order by id limit p_limit) q),'[]'::jsonb);
end; $$;
revoke all on function public.friendly_market_inbox(text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.friendly_market_inbox(text,text,uuid,integer) to service_role;

-- Public endpoint must use this narrow RPC, never read the private inbox.
create function public.friendly_market_public(p_from date,p_to date,p_recruiting boolean,p_after uuid,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare today date:=(now() at time zone 'Asia/Taipei')::date;
begin
 if p_from is null or p_to is null or p_from>p_to or p_from<date '2000-01-01' or p_to>date '2099-12-31'
 or p_recruiting is null or p_limit is null or p_limit not between 1 and 100
 then raise exception using errcode='22023',message='invalid map range'; end if;
 return coalesce((select jsonb_agg(q.snapshot order by q.id) from
 (select id, jsonb_set(public_snapshot,'{recruitment_status}',to_jsonb(
  case when (public_snapshot->>'deadline')::date<today then 'closed'
       else public_snapshot->>'recruitment_status' end)) snapshot
 from friendly_alliance.market_event_inbox
 where tenant_id='tuibile' and review_status='active' and public_end>=today
 and public_start<=p_to and public_end>=p_from and (p_after is null or id>p_after)
 and (not p_recruiting or (public_snapshot->>'recruitment_status'='open' and (public_snapshot->>'deadline')::date>=today))
 order by id limit p_limit) q),'[]'::jsonb);
end; $$;
revoke all on function public.friendly_market_public(date,date,boolean,uuid,integer) from public,anon,authenticated;
grant execute on function public.friendly_market_public(date,date,boolean,uuid,integer) to service_role;
commit;
