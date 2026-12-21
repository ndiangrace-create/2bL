-- Offline candidate: own-session location sidecar; no updates to bookings or sessions.
begin;
create table friendly_alliance.own_session_locations (
 session_id text primary key references public.sessions(id) on delete cascade,
 tenant_id text not null check(tenant_id='tuibile'),
 verified_venue text not null check(length(btrim(verified_venue)) between 1 and 240),
 verified_region text not null check(length(verified_region)<=120),
 city text not null check(city in ('台北市','新北市','基隆市','桃園市','新竹市','新竹縣','苗栗縣','台中市','彰化縣','南投縣','嘉義市','嘉義縣','雲林縣','台南市','高雄市','屏東縣','宜蘭縣','花蓮縣','台東縣','澎湖縣','金門縣','連江縣')),
 address text not null check(length(btrim(address)) between 1 and 240),
 latitude double precision not null check(latitude between 20 and 27),
 longitude double precision not null check(longitude between 117 and 125),
 enabled boolean not null default false,
 revision integer not null check(revision>0),
 reviewed_by uuid not null,
 reviewed_at timestamptz not null default now()
);
alter table friendly_alliance.own_session_locations enable row level security;
revoke all on friendly_alliance.own_session_locations from public,anon,authenticated,service_role;
create table friendly_alliance.own_session_location_log (
 id bigint generated always as identity primary key,
 session_id text not null,
 actor_id uuid,
 revision integer not null,
 action text not null check(action in ('verify','pause','invalidate')),
 check ((action='invalidate') = (actor_id is null)),
 created_at timestamptz not null default now()
);
alter table friendly_alliance.own_session_location_log enable row level security;
revoke all on friendly_alliance.own_session_location_log from public,anon,authenticated,service_role;

-- Invalidate permanently on source changes, even if the source later returns to
-- its previous values. Session UPDATE and review RPC acquire the same session
-- row first; the trigger never modifies the source session or booking rows.
-- An automatic audit event has no human actor; keep last reviewer unchanged.
create function friendly_alliance.invalidate_own_session_location()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if old.tenant_id is distinct from 'tuibile' and new.tenant_id is distinct from 'tuibile' then
  return new;
 end if;
 with invalidated as (
  update friendly_alliance.own_session_locations
   set enabled=false, revision=revision+1
   where session_id=old.id and tenant_id='tuibile'
   returning session_id,revision
 )
 insert into friendly_alliance.own_session_location_log(session_id,actor_id,revision,action)
 select session_id,null,revision,'invalidate' from invalidated;
 return new;
end; $$;
revoke all on function friendly_alliance.invalidate_own_session_location() from public,anon,authenticated,service_role;
create trigger friendly_own_location_invalidate
after update on public.sessions for each row
when (
 old.tenant_id is distinct from new.tenant_id
 or old.venue is distinct from new.venue
 or old.region is distinct from new.region
 or (old.status in ('報名中','開放中') and coalesce(new.status,'') not in ('報名中','開放中'))
 or (old.force_cancel is distinct from true and new.force_cancel is true)
)
execute function friendly_alliance.invalidate_own_session_location();

-- Only a fresh, independently authorized owner adapter may call the service RPC.
-- Session row locking serializes concurrent first writes and location changes.
create function public.friendly_own_location_review(p_tenant text,p_actor uuid,p_session text,p_revision integer,p_action text,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s jsonb; l friendly_alliance.own_session_locations%rowtype; rev integer;
 lat double precision; lon double precision; city_name text; addr text;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_session is null
 or p_session !~ '^[A-Za-z0-9_-]{1,120}$' or p_revision is null or p_revision<0 or p_revision>=2147483647
 or p_action is null or p_action not in ('verify','pause') or jsonb_typeof(p_change) is distinct from 'object'
 then raise exception using errcode='22023',message='invalid location review'; end if;
 select jsonb_build_object('venue',venue,'region',region,'status',status,'force_cancel',force_cancel)
 into s from public.sessions where id=p_session and tenant_id=p_tenant for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 select * into l from friendly_alliance.own_session_locations where session_id=p_session and tenant_id=p_tenant for update;
 rev:=coalesce(l.revision,0);
 if rev<>p_revision then return jsonb_build_object('outcome','stale'); end if;
 if p_action='pause' then
  if p_change<>'{}'::jsonb then raise exception using errcode='22023',message='invalid pause'; end if;
  if rev=0 or not l.enabled then return jsonb_build_object('outcome','invalid_transition'); end if;
  update friendly_alliance.own_session_locations set enabled=false,revision=rev+1,reviewed_by=p_actor,reviewed_at=now() where session_id=p_session;
 else
  if (p_change-array['verified','verified_venue','verified_region','city','address','latitude','longitude'])<>'{}'::jsonb
   or p_change->'verified' is distinct from 'true'::jsonb
   or jsonb_typeof(p_change->'verified_venue') is distinct from 'string'
   or jsonb_typeof(p_change->'verified_region') is distinct from 'string'
   or p_change->>'verified_venue' is distinct from s->>'venue'
   or p_change->>'verified_region' is distinct from s->>'region'
   or coalesce(length(btrim(s->>'venue')),0) not between 1 and 240
   or length(s->>'region')>120
   or s->>'venue' ~ '[[:cntrl:]]' or s->>'region' ~ '[[:cntrl:]]'
   or coalesce(s->>'status','') not in ('報名中','開放中')
   or (s->'force_cancel' is distinct from 'false'::jsonb and s->'force_cancel' is distinct from 'null'::jsonb)
   or jsonb_typeof(p_change->'city') is distinct from 'string'
   or jsonb_typeof(p_change->'address') is distinct from 'string'
   or jsonb_typeof(p_change->'latitude') is distinct from 'number'
   or jsonb_typeof(p_change->'longitude') is distinct from 'number'
   then return jsonb_build_object('outcome','missing_requirements'); end if;
  city_name:=replace(btrim(p_change->>'city'),'臺','台');
  addr:=btrim(p_change->>'address');
  begin
   lat:=(p_change->>'latitude')::double precision; lon:=(p_change->>'longitude')::double precision;
  exception when data_exception then return jsonb_build_object('outcome','missing_requirements'); end;
  if city_name not in ('台北市','新北市','基隆市','桃園市','新竹市','新竹縣','苗栗縣','台中市','彰化縣','南投縣','嘉義市','嘉義縣','雲林縣','台南市','高雄市','屏東縣','宜蘭縣','花蓮縣','台東縣','澎湖縣','金門縣','連江縣')
   or length(addr) not between 1 and 240 or p_change->>'address' ~ '[[:cntrl:]]'
   or lat not between 20 and 27 or lon not between 117 and 125
   then return jsonb_build_object('outcome','missing_requirements'); end if;
  insert into friendly_alliance.own_session_locations(session_id,tenant_id,verified_venue,verified_region,city,address,latitude,longitude,enabled,revision,reviewed_by)
  values(p_session,p_tenant,s->>'venue',s->>'region',city_name,addr,lat,lon,true,rev+1,p_actor)
  on conflict(session_id) do update set verified_venue=excluded.verified_venue,verified_region=excluded.verified_region,
   city=excluded.city,address=excluded.address,latitude=excluded.latitude,longitude=excluded.longitude,
   enabled=true,revision=excluded.revision,reviewed_by=excluded.reviewed_by,reviewed_at=now()
   where friendly_alliance.own_session_locations.tenant_id=excluded.tenant_id;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
 end if;
 insert into friendly_alliance.own_session_location_log(session_id,actor_id,revision,action) values(p_session,p_actor,rev+1,p_action);
 return jsonb_build_object('outcome','saved','revision',rev+1,'enabled',p_action='verify');
end; $$;
revoke all on function public.friendly_own_location_review(text,uuid,text,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_own_location_review(text,uuid,text,integer,text,jsonb) to service_role;

-- Server-only input for the existing JS projection, not a browser-facing RPC.
-- Re-read current session fields and never expose private fields or reviewer identity.
create function public.friendly_own_location_read(p_tenant text,p_session text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_session is null or p_session !~ '^[A-Za-z0-9_-]{1,120}$'
 then raise exception using errcode='22023',message='invalid location query'; end if;
 return (select jsonb_build_object(
 'session',jsonb_build_object('id',s.id,'tenant_id',s.tenant_id,'name',s.name,'organizer',s.organizer,'venue',s.venue,'region',s.region,'status',s.status,'force_cancel',s.force_cancel,'dates_json',s.dates_json)
 || case when to_jsonb(s) ? 'registration_schedule_json' then jsonb_build_object('registration_schedule_json',to_jsonb(s)->'registration_schedule_json') else '{}'::jsonb end,
 'location',case when l.session_id is null then null else jsonb_build_object(
 'tenant_id',l.tenant_id,'session_id',l.session_id,'verified',true,
 'enabled',l.enabled and l.verified_venue=s.venue and l.verified_region=s.region
  and coalesce(s.status,'') in ('報名中','開放中') and s.force_cancel is not true,
 'verified_venue',l.verified_venue,'verified_region',l.verified_region,'city',l.city,'address',l.address,
 'latitude',l.latitude,'longitude',l.longitude,'revision',l.revision) end)
 from public.sessions s left join friendly_alliance.own_session_locations l on l.session_id=s.id and l.tenant_id=s.tenant_id
 where s.id=p_session and s.tenant_id=p_tenant);
end; $$;
revoke all on function public.friendly_own_location_read(text,text) from public,anon,authenticated;
grant execute on function public.friendly_own_location_read(text,text) to service_role;
-- SQL prefilter is conservative; JS validates the whole array and alias precedence.
create function friendly_alliance.own_dates_may_match(raw jsonb,p_from text,p_to text)
returns boolean language plpgsql immutable set search_path=pg_catalog as $$
declare dates jsonb;
begin
 if p_from is null and p_to is null then return true; end if;
 dates:=raw;
 if jsonb_typeof(dates)='string' then
  begin dates:=(dates#>>'{}')::jsonb;
  exception when data_exception then return false; end;
 end if;
 if jsonb_typeof(dates) is distinct from 'array' then return false; end if;
 if jsonb_array_length(dates) not between 1 and 366 then return false; end if;
 return exists(
  select 1 from jsonb_array_elements(dates) e(v)
  cross join lateral (values
   (case when jsonb_typeof(e.v)='string' then e.v#>>'{}' end),
   (e.v->>'date'),(e.v->>'value'),(e.v->>'key')
  ) as candidate(d)
  where candidate.d ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   and (candidate.d collate "C") >= p_from
   and (candidate.d collate "C") <= p_to
 );
end; $$;
revoke all on function friendly_alliance.own_dates_may_match(jsonb,text,text) from public,anon,authenticated,service_role;

-- Do not install a defaulted overload alongside the previous three-argument RPC.
do $own_page_signature$ begin
 if to_regprocedure('public.friendly_own_location_page(text,text,integer)') is not null
 then raise exception 'Legacy own location page already exists; reconcile before upgrade'; end if;
end $own_page_signature$;

-- Optional bounds retain the internal unfiltered diagnostic contract.
create function public.friendly_own_location_page(p_tenant text,p_after text,p_limit integer,p_from text default null,p_to text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile'
 or (p_after is not null and p_after !~ '^[A-Za-z0-9_-]{1,120}$')
 or p_limit is null or p_limit not between 1 and 100
 or ((p_from is null) <> (p_to is null))
 or (p_from is not null and (p_from !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  or p_to !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_from collate "C">p_to collate "C"))
 then raise exception using errcode='22023',message='invalid location page'; end if;
 return (select coalesce(jsonb_agg(public.friendly_own_location_read(p_tenant,q.session_id) order by q.session_id collate "C"),'[]'::jsonb)
 from (select l.session_id
 from friendly_alliance.own_session_locations l join public.sessions s on s.id=l.session_id and s.tenant_id=l.tenant_id
 where l.tenant_id=p_tenant and l.enabled and l.verified_venue=s.venue and l.verified_region=s.region
 and s.status in ('報名中','開放中') and s.force_cancel is not true
 and l.session_id ~ '^[A-Za-z0-9_-]{1,120}$'
 and friendly_alliance.own_dates_may_match(to_jsonb(s.dates_json),p_from,p_to)
 and (p_after is null or l.session_id collate "C">p_after collate "C")
 order by l.session_id collate "C" limit p_limit) q);
end; $$;
revoke all on function public.friendly_own_location_page(text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.friendly_own_location_page(text,text,integer,text,text) to service_role;
commit;
