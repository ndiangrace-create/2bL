-- Additive Coser date assignment and individual arrival log; candidate only.
-- Existing coser_entry checked_in_at, door verification, receipt, fees and payments are NEVER changed.
begin;
create table bl_agreement_private.coser_date_plan(
 tenant text not null,session_id text not null,receipt_id uuid not null,kind text not null,
 revision uuid not null,actor_id uuid not null,updated_at timestamptz not null default clock_timestamp(),
 primary key(tenant,session_id,receipt_id,kind),
 foreign key(tenant,session_id,receipt_id,kind) references public.coser_entry(tenant_id,session_id,receipt_id,kind)
);
create table bl_agreement_private.coser_day_assignment(
 tenant text not null,session_id text not null,receipt_id uuid not null,kind text not null,activity_date date not null,
 source text not null check(source='organizer-confirmed'),assigned_at timestamptz not null default clock_timestamp(),
 primary key(tenant,session_id,receipt_id,kind,activity_date),
 foreign key(tenant,session_id,receipt_id,kind) references bl_agreement_private.coser_date_plan
);
create table bl_agreement_private.coser_person_day_ops(
 tenant text not null,session_id text not null,receipt_id uuid not null,kind text not null,activity_date date not null,role text not null,
 checked_in_at timestamptz,updated_at timestamptz not null default clock_timestamp(),actor_id uuid not null,
 primary key(tenant,session_id,receipt_id,kind,activity_date,role),
 foreign key(tenant,session_id,receipt_id,kind,activity_date) references bl_agreement_private.coser_day_assignment,
 check((kind='duo' and role in ('duo-1','duo-2')) or (kind in ('solo','talent','debut','photographer') and role=kind))
);
create table bl_agreement_private.coser_date_audit(
 id bigint generated always as identity primary key,tenant text not null,session_id text not null,receipt_id uuid not null,kind text not null,
 actor_id uuid not null,event text not null check(event in ('replace-dates','individual-arrival')),
 before_state jsonb,after_state jsonb,created_at timestamptz not null default clock_timestamp()
);
alter table bl_agreement_private.coser_date_plan enable row level security;
alter table bl_agreement_private.coser_day_assignment enable row level security;
alter table bl_agreement_private.coser_person_day_ops enable row level security;
alter table bl_agreement_private.coser_date_audit enable row level security;
revoke all on bl_agreement_private.coser_date_plan,bl_agreement_private.coser_day_assignment,bl_agreement_private.coser_person_day_ops,bl_agreement_private.coser_date_audit from public,anon,authenticated,service_role;

-- Allowed schedule only, never evidence that a participant selected or attended a day.
create function bl_agreement_private.coser_allowed_dates(t text,s text,k text)
returns text[] language sql stable security definer set search_path='' as $f$
 select coalesce(array_agg(distinct x.day_text order by x.day_text),'{}'::text[])
 from public.sessions se join public.coser_event_option o on o.tenant_id=se.tenant_id and o.session_id=se.id
 cross join lateral jsonb_array_elements(case when jsonb_typeof(se.dates_json::jsonb)='array' then se.dates_json::jsonb else '[]'::jsonb end) d
 cross join lateral (select case when jsonb_typeof(d)='object' then coalesce(d->>'date',d->>'value',d->>'key','') else d#>>'{}' end as day_text) x
 where se.tenant_id=t and se.id=s and o.kind=k and x.day_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  and (o.available_dates is null or o.available_dates='[]'::jsonb or (jsonb_typeof(o.available_dates)='array' and o.available_dates ? x.day_text));
$f$;
-- Only verified current source is photographer's explicit availability. Availability is NOT assignment.
-- No parsing of performance.times, date of birth, stageOrder, current date, or general options.
create function bl_agreement_private.coser_declared_dates(t text,s text,r uuid,k text)
returns text[] language sql stable security definer set search_path='' as $f$
 select coalesce(array_agg(distinct d.day_text order by d.day_text),'{}'::text[])
 from public.coser_receipt rec join public.coser_entry e on (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(rec.tenant_id,rec.session_id,rec.id,rec.member_id)
 join public.coser_wire_staged_show sh on (sh.t,sh.s,sh.m,sh.request_id,sh.kind,sh.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,e.protected_ref)
 cross join lateral jsonb_array_elements_text(case when jsonb_typeof(sh.payload->'availability')='array' then sh.payload->'availability' else '[]'::jsonb end) d(day_text)
 where rec.tenant_id=t and rec.session_id=s and rec.id=r and e.kind=k and k='photographer'
  and sh.expires>clock_timestamp() and d.day_text=any(bl_agreement_private.coser_allowed_dates(t,s,k));
$f$;
revoke all on function bl_agreement_private.coser_allowed_dates(text,text,text),bl_agreement_private.coser_declared_dates(text,text,uuid,text) from public,anon,authenticated,service_role;

-- Explicit authorized organizer assignment with optimistic revision; no automatic historical backfill.
create function public.bl_agreement_candidate_coser_date_assign(t text,s text,r uuid,k text,dates jsonb,expected uuid,a uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare old bl_agreement_private.coser_date_plan%rowtype; new_revision uuid:=gen_random_uuid(); wanted date[]; old_dates date[];
 allowed text[]; declared text[];
begin
 if a is null or t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' or k not in ('solo','duo','talent','debut','photographer')
  or jsonb_typeof(dates) is distinct from 'array' or jsonb_array_length(dates)>31 then return jsonb_build_object('ok',false,'code','invalid');end if;
 perform 1 from public.coser_entry e where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=(t,s,r,k) and e.status='accepted' for update;
 if not found then return jsonb_build_object('ok',false,'code','not-accepted');end if;
 select * into old from bl_agreement_private.coser_date_plan p where (p.tenant,p.session_id,p.receipt_id,p.kind)=(t,s,r,k) for update;
 if (found and old.revision is distinct from expected) or (not found and expected is not null) then return jsonb_build_object('ok',false,'code','stale');end if;
 allowed:=bl_agreement_private.coser_allowed_dates(t,s,k);
 if exists(select 1 from jsonb_array_elements(dates) x where jsonb_typeof(x)<>'string' or x#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not (x#>>'{}'=any(allowed)))
  then return jsonb_build_object('ok',false,'code','invalid-date');end if;
 select coalesce(array_agg(distinct (x#>>'{}')::date order by (x#>>'{}')::date),'{}'::date[]) into wanted from jsonb_array_elements(dates) x;
 if cardinality(wanted)<>jsonb_array_length(dates) then return jsonb_build_object('ok',false,'code','duplicate-date');end if;
 -- If photographer declared available dates, do not silently schedule outside those dates.
 declared:=bl_agreement_private.coser_declared_dates(t,s,r,k);
 if k='photographer' and cardinality(declared)>0 and exists(select 1 from unnest(wanted) x where not (x::text=any(declared))) then
  return jsonb_build_object('ok',false,'code','outside-declared-availability');end if;
 select coalesce(array_agg(p.activity_date order by p.activity_date),'{}'::date[]) into old_dates from bl_agreement_private.coser_day_assignment p
 where (p.tenant,p.session_id,p.receipt_id,p.kind)=(t,s,r,k);
 if old_dates=wanted and old.revision is not null then return jsonb_build_object('ok',true,'replayed',true,'revision',old.revision,'dates',to_jsonb(old_dates));end if;
 if exists(select 1 from bl_agreement_private.coser_person_day_ops p where (p.tenant,p.session_id,p.receipt_id,p.kind)=(t,s,r,k) and not(p.activity_date=any(wanted)))
  then return jsonb_build_object('ok',false,'code','attendance-exists');end if;
 insert into bl_agreement_private.coser_date_plan(tenant,session_id,receipt_id,kind,revision,actor_id)
 values(t,s,r,k,new_revision,a)
 on conflict(tenant,session_id,receipt_id,kind) do update set revision=excluded.revision,actor_id=excluded.actor_id,updated_at=clock_timestamp();
 delete from bl_agreement_private.coser_day_assignment p where (p.tenant,p.session_id,p.receipt_id,p.kind)=(t,s,r,k) and not(p.activity_date=any(wanted));
 insert into bl_agreement_private.coser_day_assignment(tenant,session_id,receipt_id,kind,activity_date,source)
 select t,s,r,k,d,'organizer-confirmed' from unnest(wanted) d
 on conflict do nothing;
 insert into bl_agreement_private.coser_date_audit(tenant,session_id,receipt_id,kind,actor_id,event,before_state,after_state)
 values(t,s,r,k,a,'replace-dates',to_jsonb(old_dates),to_jsonb(wanted));
 return jsonb_build_object('ok',true,'revision',new_revision,'dates',to_jsonb(wanted));
exception when invalid_datetime_format or datetime_field_overflow then return jsonb_build_object('ok',false,'code','invalid-date');
end $f$;

-- Separate day/person arrival; preserve existing overall competition check-in and role door gates.
create function public.bl_agreement_candidate_coser_day_arrival(t text,s text,r uuid,k text,d date,person_role text,checked boolean,a uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare ent public.coser_entry%rowtype; prior timestamptz; new_stamp timestamptz;
begin
 if a is null or checked is null or d is null or t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
  or not ((k='duo' and person_role in ('duo-1','duo-2')) or(k in ('solo','talent','debut','photographer') and person_role=k))
 then return jsonb_build_object('ok',false,'code','invalid');end if;
 select * into ent from public.coser_entry e where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=(t,s,r,k) and e.status='accepted' for update;
 if not found then return jsonb_build_object('ok',false,'code','not-accepted');end if;
 if not exists(select 1 from bl_agreement_private.coser_day_assignment p where (p.tenant,p.session_id,p.receipt_id,p.kind,p.activity_date)=(t,s,r,k,d) for share)
  then return jsonb_build_object('ok',false,'code','date-not-assigned');end if;
 if not (d::text=any(bl_agreement_private.coser_allowed_dates(t,s,k))) then return jsonb_build_object('ok',false,'code','invalid-date');end if;
 if checked and ((person_role='duo-1' and ent.door_a_verified is distinct from true)
   or(person_role='duo-2' and ent.door_b_verified is distinct from true) or(person_role='solo' and ent.solo_door_verified is distinct from true))
  then return jsonb_build_object('ok',false,'code','door-verification-required');end if;
 select x.checked_in_at into prior from bl_agreement_private.coser_person_day_ops x where (x.tenant,x.session_id,x.receipt_id,x.kind,x.activity_date,x.role)=(t,s,r,k,d,person_role) for update;
 if (checked and prior is not null) or (not checked and prior is null) then return jsonb_build_object('ok',true,'replayed',true,'checkedIn',checked);end if;
 new_stamp:=case when checked then clock_timestamp() else null end;
 insert into bl_agreement_private.coser_person_day_ops(tenant,session_id,receipt_id,kind,activity_date,role,checked_in_at,actor_id)
 values(t,s,r,k,d,person_role,new_stamp,a)
 on conflict(tenant,session_id,receipt_id,kind,activity_date,role) do update set checked_in_at=excluded.checked_in_at,actor_id=excluded.actor_id,updated_at=clock_timestamp();
 insert into bl_agreement_private.coser_date_audit(tenant,session_id,receipt_id,kind,actor_id,event,before_state,after_state)
 values(t,s,r,k,a,'individual-arrival',jsonb_build_object('date',d,'role',person_role,'checkedIn',prior is not null),jsonb_build_object('date',d,'role',person_role,'checkedIn',checked));
 return jsonb_build_object('ok',true,'checkedIn',checked);
end $f$;

-- Accepted entries with unknown or changed date require explicit organizer review.
create function public.bl_agreement_candidate_coser_date_list(t text,s text,p_after int,p_limit int)
returns jsonb language sql stable security definer set search_path='' as $f$
 with all_entries as (
  select e.*, (row_number() over(order by r.created_at,r.id,e.kind))::int sequence
  from public.coser_receipt r join public.coser_entry e on (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
  where e.tenant_id=t and e.session_id=s and t='tuibile' and s='SES_46f5567c897d42a181d6'
 ), accepted as (
  select e.receipt_id,e.kind,e.sequence,p.revision,bl_agreement_private.coser_allowed_dates(t,s,e.kind) allowed,
   bl_agreement_private.coser_declared_dates(t,s,e.receipt_id,e.kind) declared,
   coalesce((select array_agg(d.activity_date::text order by d.activity_date) from bl_agreement_private.coser_day_assignment d
    where(d.tenant,d.session_id,d.receipt_id,d.kind)=(t,s,e.receipt_id,e.kind)),'{}'::text[]) assigned
  from all_entries e left join bl_agreement_private.coser_date_plan p on (p.tenant,p.session_id,p.receipt_id,p.kind)=(t,s,e.receipt_id,e.kind)
  where e.status='accepted'
 ), states as (
  select a.*,case when cardinality(a.assigned)=0 then '日期未確認' when not(a.assigned<@a.allowed) then '日期需重新確認' else '已確認' end state
  from accepted a
 ), page as (
  select * from states where sequence>coalesce(p_after,0) and p_limit between 1 and 100 order by sequence limit least(greatest(p_limit,1),100)+1
 )
 select jsonb_build_object('ok',true,
  'dateUnconfirmedCount',(select count(*) from states where state<>'已確認'),
  'records',coalesce((select jsonb_agg(jsonb_build_object('receipt',p.receipt_id,'kind',p.kind,'registrationNumber',p.sequence::text,
   'revision',p.revision,'allowedDates',to_jsonb(p.allowed),'declaredDates',to_jsonb(p.declared),'assignedDates',to_jsonb(p.assigned),'dateState',p.state)
   order by p.sequence) from (select * from page limit least(greatest(p_limit,1),100)) p),'[]'::jsonb),
  'nextCursor',case when (select count(*) from page)>p_limit then (select max(x.sequence) from (select sequence from page limit p_limit)x) else null end)
 where p_limit between 1 and 100 and coalesce(p_after,0)>=0;
$f$;
-- Date-specific attendance roster: only explicitly assigned accepted entries, not general schedule.
-- Does not use existing overall checked_in_at or infer individual attendance.
create function public.bl_agreement_candidate_coser_day_roster(t text,s text,d date)
returns jsonb language sql stable security definer set search_path='' as $f$
 with all_entries as (
  select e.*, (row_number() over(order by r.created_at,r.id,e.kind))::int sequence
  from public.coser_receipt r join public.coser_entry e on (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
  where e.tenant_id=t and e.session_id=s and t='tuibile' and s='SES_46f5567c897d42a181d6'
 ), accepted as (
  select e.*,bl_agreement_private.coser_allowed_dates(t,s,e.kind) allowed,
   coalesce((select array_agg(x.activity_date::text) from bl_agreement_private.coser_day_assignment x where(x.tenant,x.session_id,x.receipt_id,x.kind)=(t,s,e.receipt_id,e.kind)),'{}'::text[]) assigned
  from all_entries e where e.status='accepted'
 ), rows as (
  select e.receipt_id,e.kind,e.sequence,rr.role,ss.signer_label,
   op.checked_in_at is not null checked_in
  from accepted e cross join lateral unnest(case when e.kind='duo' then array['duo-1','duo-2'] else array[e.kind] end) rr(role)
  left join bl_agreement_private.signing_scopes ss on ss.tenant=t and ss.session_id=s and ss.registration_id=e.receipt_id::text and ss.role=rr.role and ss.enabled
  left join bl_agreement_private.coser_person_day_ops op on (op.tenant,op.session_id,op.receipt_id,op.kind,op.activity_date,op.role)=(t,s,e.receipt_id,e.kind,d,rr.role)
  where d::text=any(e.assigned) and e.assigned<@e.allowed
 ), bounded as (select * from rows order by receipt_id,kind,role limit 5001)
 select case when (select count(*) from bounded)>5000 then jsonb_build_object('ok',false,'code','too-many-roster-rows')
 else jsonb_build_object('ok',true,
   'dateUnconfirmedCount',(select count(*) from accepted x where cardinality(x.assigned)=0 or not(x.assigned<@x.allowed)),
   'records',coalesce((select jsonb_agg(jsonb_build_object('tenant',t,'sessionId',s,'activityDate',d,'registrationId',r.receipt_id,
    'registrationNumber',r.sequence::text,'role',r.role,'signer',jsonb_build_object('label',coalesce(nullif(btrim(r.signer_label),''),'（姓名待核）')),
    'checkedIn',r.checked_in) order by r.receipt_id,r.kind,r.role) from bounded r),'[]'::jsonb)) end
 where d is not null and t='tuibile' and s='SES_46f5567c897d42a181d6'
 and exists(select 1 from public.coser_event_option o where o.tenant_id=t and o.session_id=s and d::text=any(bl_agreement_private.coser_allowed_dates(t,s,o.kind)));
$f$;
revoke all on function public.bl_agreement_candidate_coser_date_assign(text,text,uuid,text,jsonb,uuid,uuid),
 public.bl_agreement_candidate_coser_day_arrival(text,text,uuid,text,date,text,boolean,uuid),
 public.bl_agreement_candidate_coser_date_list(text,text,int,int),public.bl_agreement_candidate_coser_day_roster(text,text,date)
 from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_date_assign(text,text,uuid,text,jsonb,uuid,uuid),
 public.bl_agreement_candidate_coser_day_arrival(text,text,uuid,text,date,text,boolean,uuid),
 public.bl_agreement_candidate_coser_date_list(text,text,int,int),public.bl_agreement_candidate_coser_day_roster(text,text,date)
 to service_role;
commit;
