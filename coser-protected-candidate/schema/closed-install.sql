begin;
do $verify_target$
begin
  if not exists (select 1 from public.sessions s where s.tenant_id='tuibile' and s.id='SES_46f5567c897d42a181d6' and s.type='體驗活動' and s.status='已關閉')
    or exists (select 1 from public.registrations r where r.tenant_id='tuibile' and r.session_id='SES_46f5567c897d42a181d6')
    or not exists (select 1 from public.sessions s where s.tenant_id='tuibile' and s.id='SES_bf847a1e79114d31a87d' and s.type='市集場次') then
    raise exception '2BL designated empty and closed experience or preserved market did not match';
  end if;
end $verify_target$;
-- Staging candidate: no published configuration, no changes to existing 2BL tables.
-- Run only in an isolated environment until review and deployment approval.

create table public.coser_event_config (
 tenant_id text not null check(tenant_id='tuibile'),
 session_id text not null check(session_id='SES_46f5567c897d42a181d6'),
 accepting boolean not null default false,
 start_at timestamptz,
 end_at timestamptz,
 primary key (tenant_id,session_id),
 check(not accepting or (start_at is not null and end_at is not null and end_at>start_at))
);
create table public.coser_event_option (
 tenant_id text not null, session_id text not null,
 kind text not null check(kind in ('duo','talent','debut')),
 accepting boolean not null default false,
 capacity int check(capacity between 1 and 10000),
 rule_version text check(length(rule_version) between 1 and 100),
 rule_text text check(length(rule_text) between 1 and 50000),
 primary key(tenant_id,session_id,kind),
 foreign key(tenant_id,session_id) references public.coser_event_config,
 check(not accepting or (capacity is not null and rule_version is not null and rule_text is not null))
);
create table public.coser_receipt (
 tenant_id text not null,session_id text not null,id uuid not null default gen_random_uuid(),
 member_id text not null check(length(member_id) between 1 and 160),
 request_id uuid not null,hmac text not null check(hmac ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,session_id,id),
 unique(tenant_id,session_id,id,member_id),
 unique(tenant_id,session_id,member_id,request_id),
 foreign key(tenant_id,session_id) references public.coser_event_config
);
create table public.coser_entry (
 tenant_id text not null,session_id text not null,receipt_id uuid not null,kind text not null,member_id text not null,
 status text not null default 'pending' check(status in ('pending','supplement','accepted','rejected','cancelled')),
 rule_version text not null, safe_summary text not null check(length(safe_summary) between 1 and 1000),
 performer_member_id text check(length(performer_member_id) between 1 and 160),
 stage_order int check(stage_order between 1 and 10000),
 checked_in_at timestamptz,
 actor_note text not null default '' check(length(actor_note)<=300),
 -- This is an opaque, verified service reference only; never select it in public/ordinary roster reads.
 protected_ref uuid not null,
 -- Optional production-generated identity fingerprint for the verified pair, not a client request value.
 duo_pair_hmac text check(duo_pair_hmac ~ '^[0-9a-f]{64}$'),
 check(kind<>'duo' or duo_pair_hmac is not null),
 primary key(tenant_id,session_id,receipt_id,kind),
 foreign key(tenant_id,session_id,receipt_id,member_id) references public.coser_receipt(tenant_id,session_id,id,member_id),
 foreign key(tenant_id,session_id,kind) references public.coser_event_option
);
create unique index coser_one_active_item on public.coser_entry(tenant_id,session_id,coalesce(performer_member_id, member_id),kind)
 where status in ('pending','supplement','accepted');
create unique index coser_one_active_pair on public.coser_entry(tenant_id,session_id,duo_pair_hmac)
 where kind='duo' and status in ('pending','supplement','accepted');
create unique index coser_stage_order_unique on public.coser_entry(tenant_id,session_id,stage_order)
 where stage_order is not null and status='accepted';
create index coser_entry_capacity on public.coser_entry(tenant_id,session_id,kind)
 where status in ('pending','supplement','accepted');
create table public.coser_review_audit (
 tenant_id text not null,session_id text not null,receipt_id uuid not null,kind text not null,
 sequence bigint generated always as identity primary key, old_status text not null, new_status text not null, actor_id text not null,
 changed_at timestamptz not null default clock_timestamp(),
 foreign key(tenant_id,session_id,receipt_id,kind) references public.coser_entry
);
alter table public.coser_event_config enable row level security;
alter table public.coser_event_option enable row level security;
alter table public.coser_receipt enable row level security;
alter table public.coser_entry enable row level security;
alter table public.coser_review_audit enable row level security;
revoke all on public.coser_event_config,public.coser_event_option,public.coser_receipt,public.coser_entry,public.coser_review_audit from PUBLIC,anon,authenticated,service_role;
-- Least privilege for service-only settings and server-side projections; no direct API client access.
grant select,insert,update on public.coser_event_config,public.coser_event_option to service_role;
grant select(tenant_id,session_id,id,member_id,created_at) on public.coser_receipt to service_role;
grant select(tenant_id,session_id,receipt_id,kind,member_id,status,rule_version,safe_summary,stage_order,checked_in_at) on public.coser_entry to service_role;
create function public.coser_receive(
 p_tenant text,p_session text,p_member text,p_key uuid,p_hmac text,p_entries jsonb
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare cfg public.coser_event_config%rowtype; opt public.coser_event_option%rowtype;
 prev public.coser_receipt%rowtype; rid uuid; record jsonb; k text;n int; subject text;
begin
 if p_tenant is distinct from 'tuibile' or p_session is distinct from 'SES_46f5567c897d42a181d6' then
  return jsonb_build_object('ok',false,'code','scope');
 end if;
 if p_member is null or length(p_member) not between 1 and 160 or p_key is null or p_hmac is null or p_hmac !~ '^[0-9a-f]{64}$'
  or jsonb_typeof(p_entries) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
 select * into cfg from public.coser_event_config where tenant_id=p_tenant and session_id=p_session for update;
 if not found then return jsonb_build_object('ok',false,'code','closed'); end if;
 select * into prev from public.coser_receipt where tenant_id=p_tenant and session_id=p_session and member_id=p_member and request_id=p_key;
 if found then
  if prev.hmac<>p_hmac then return jsonb_build_object('ok',false,'code','retry_mismatch'); end if;
  return jsonb_build_object('ok',true,'receipt',prev.id,'replayed',true);
 end if;
 if not cfg.accepting or clock_timestamp()<cfg.start_at or clock_timestamp()>=cfg.end_at then
  return jsonb_build_object('ok',false,'code','closed');
 end if;
 if p_entries='{}'::jsonb then return jsonb_build_object('ok',false,'code','invalid'); end if;
 for k,record in select key,value from jsonb_each(p_entries) order by key loop
  if k not in ('duo','talent','debut') or jsonb_typeof(record) is distinct from 'object'
    or coalesce(length(record->>'summary'),0) not between 1 and 1000
    or coalesce(record->>'protected_ref','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or (k='duo' and coalesce(record->>'duo_pair_hmac','') !~ '^[0-9a-f]{64}$')
    then return jsonb_build_object('ok',false,'code','invalid','kind',k); end if;
  subject:=coalesce(record->>'performer_member_id',p_member);
  if length(subject) not between 1 and 160 or (subject<>p_member and (k='duo' or not p_entries ? 'duo'))
    then return jsonb_build_object('ok',false,'code','invalid','kind',k); end if;
  select * into opt from public.coser_event_option where tenant_id=p_tenant and session_id=p_session and kind=k for update;
  if not found or not opt.accepting then return jsonb_build_object('ok',false,'code','closed','kind',k); end if;
  if record->>'rule_version' is distinct from opt.rule_version then return jsonb_build_object('ok',false,'code','rules','kind',k); end if;
  if exists(select 1 from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.kind=k
   and (coalesce(e.performer_member_id,e.member_id)=subject or (k='duo' and e.duo_pair_hmac=record->>'duo_pair_hmac')) and e.status in ('pending','supplement','accepted'))
   then return jsonb_build_object('ok',false,'code','duplicate','kind',k); end if;
  select count(*) into n from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.kind=k and e.status in ('pending','supplement','accepted');
  if n>=opt.capacity then return jsonb_build_object('ok',false,'code','capacity','kind',k); end if;
 end loop;
 insert into public.coser_receipt(tenant_id,session_id,member_id,request_id,hmac)
 values(p_tenant,p_session,p_member,p_key,p_hmac) returning id into rid;
 for k,record in select key,value from jsonb_each(p_entries) loop
  insert into public.coser_entry(tenant_id,session_id,receipt_id,kind,member_id,rule_version,safe_summary,protected_ref,duo_pair_hmac,performer_member_id)
  values(p_tenant,p_session,rid,k,p_member,record->>'rule_version',record->>'summary',(record->>'protected_ref')::uuid,
   case when k='duo' then record->>'duo_pair_hmac' else null end,record->>'performer_member_id');
 end loop;
 return jsonb_build_object('ok',true,'receipt',rid);
end $f$;
revoke all on function public.coser_receive(text,text,text,uuid,text,jsonb) from PUBLIC,anon,authenticated;
grant execute on function public.coser_receive(text,text,text,uuid,text,jsonb) to service_role;
create function public.coser_review(
 p_tenant text,p_session text,p_receipt uuid,p_kind text,p_state text,p_next text,p_actor text,p_note text default ''
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare ent public.coser_entry%rowtype; cap int;
begin
 if p_tenant is distinct from 'tuibile' or p_session is distinct from 'SES_46f5567c897d42a181d6' then
  return jsonb_build_object('ok',false,'code','scope');
 end if;
 if p_next is null or p_next not in ('pending','supplement','accepted','rejected','cancelled') or p_actor is null or length(p_actor) not between 1 and 160 or length(coalesce(p_note,''))>300 then
  return jsonb_build_object('ok',false,'code','invalid');
 end if;
 perform 1 from public.coser_event_config where tenant_id=p_tenant and session_id=p_session for update;
 select capacity into cap from public.coser_event_option where tenant_id=p_tenant and session_id=p_session and kind=p_kind for update;
 select * into ent from public.coser_entry where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind=p_kind for update;
 if not found then return jsonb_build_object('ok',false,'code','missing');end if;
 if ent.status is distinct from p_state then return jsonb_build_object('ok',false,'code','stale');end if;
 if ent.status in ('rejected','cancelled') and p_next in ('pending','supplement','accepted') then
  if cap is null or cap<=(select count(*) from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.kind=p_kind and e.status in ('pending','supplement','accepted')) then
   return jsonb_build_object('ok',false,'code','capacity');
  end if;
  if exists(select 1 from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.kind=p_kind and e.status in ('pending','supplement','accepted') and
   (coalesce(e.performer_member_id,e.member_id)=coalesce(ent.performer_member_id,ent.member_id) or (p_kind='duo' and e.duo_pair_hmac=ent.duo_pair_hmac))) then
    return jsonb_build_object('ok',false,'code','duplicate');
  end if;
 end if;
 update public.coser_entry set status=p_next,actor_note=coalesce(p_note,''),
 stage_order=case when p_next='accepted' then stage_order else null end,
 checked_in_at=case when p_next='accepted' then checked_in_at else null end where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind=p_kind;
 insert into public.coser_review_audit(tenant_id,session_id,receipt_id,kind,old_status,new_status,actor_id)
 values(p_tenant,p_session,p_receipt,p_kind,ent.status,p_next,p_actor);
 return jsonb_build_object('ok',true);
end $f$;
revoke all on function public.coser_review(text,text,uuid,text,text,text,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_review(text,text,uuid,text,text,text,text,text) to service_role;
create function public.coser_update_stage_or_checkin(
 p_tenant text,p_session text,p_receipt uuid,p_kind text,p_action text,p_order int,p_checked bool
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare row_data public.coser_entry%rowtype; stamp timestamptz;
begin
 if p_tenant is distinct from 'tuibile' or p_session is distinct from 'SES_46f5567c897d42a181d6' then
   return jsonb_build_object('ok',false,'code','scope');
 end if;
 if p_action is null or p_action not in ('stage','checkin') or
    (p_action='stage' and p_order is not null and p_order not between 1 and 10000) or
    (p_action='checkin' and p_checked is null) then return jsonb_build_object('ok',false,'code','invalid');end if;
 perform 1 from public.coser_event_config where tenant_id=p_tenant and session_id=p_session for update;
 select * into row_data from public.coser_entry where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind=p_kind for update;
 if not found or row_data.status<>'accepted' then return jsonb_build_object('ok',false,'code','missing');end if;
 if p_action='stage' then
   if p_order is not null and exists(select 1 from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.stage_order=p_order and e.status='accepted' and (e.receipt_id<>p_receipt or e.kind<>p_kind)) then
    return jsonb_build_object('ok',false,'code','used_stage_order');
   end if;
   update public.coser_entry set stage_order=p_order where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind=p_kind;
 else 
   stamp=case when p_checked then coalesce(row_data.checked_in_at,clock_timestamp()) else null end;
   update public.coser_entry set checked_in_at=stamp where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind=p_kind;
 end if;
 return jsonb_build_object('ok',true);
end $f$;
revoke all on function public.coser_update_stage_or_checkin(text,text,uuid,text,text,int,bool) from PUBLIC,anon,authenticated;
grant execute on function public.coser_update_stage_or_checkin(text,text,uuid,text,text,int,bool) to service_role;

-- Isolation only. Apply to an ephemeral DB after candidate-postgres.sql and protected-pg/atomic.sql.

create function public.coser_wire_public_settings(t text,s text) returns jsonb
 language sql security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(o.kind,jsonb_build_object(
   'open',cfg.accepting and o.accepting and clock_timestamp()>=cfg.start_at and clock_timestamp()<cfg.end_at,
   'limit',o.capacity,'rule',o.rule_text,'version',o.rule_version,'used',(select count(*)
     from public.coser_entry e where e.tenant_id=o.tenant_id and e.session_id=o.session_id and e.kind=o.kind
      and e.status in ('pending','supplement','accepted'))
 )), '{}'::jsonb) from public.coser_event_config cfg join public.coser_event_option o using(tenant_id,session_id)
 where cfg.tenant_id=t and cfg.session_id=s and t='tuibile' and s='SES_46f5567c897d42a181d6';
$$;
create function public.coser_wire_read_mine(t text,s text,m text) returns jsonb
 language sql security definer set search_path='' as $$
 select jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
   'receipt',r.id,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary
 ) order by r.created_at desc,r.id,e.kind),'[]'::jsonb))
 from public.coser_receipt r join public.coser_entry e on (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 where r.tenant_id=t and r.session_id=s and t='tuibile' and s='SES_46f5567c897d42a181d6' and (r.member_id=m or e.performer_member_id=m);
$$;
revoke all on function public.coser_wire_public_settings(text,text),public.coser_wire_read_mine(text,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_wire_public_settings(text,text),public.coser_wire_read_mine(text,text,text) to service_role;


-- Candidate only. Deploy exclusively to 2BL with approved schedule and private Storage.

create table public.coser_native_settings (
 tenant_id text not null check(tenant_id='tuibile'), session_id text not null,
 approved bool not null default false, public_enabled bool not null default false,
 private_until timestamptz not null, approved_at timestamptz,
 primary key(tenant_id,session_id)
);
create table public.coser_native_photo (
 ref uuid primary key default gen_random_uuid(),
 tenant_id text not null,session_id text not null,member_id text not null,request_id uuid not null,
 kind text not null check(kind in ('duo','debut','talent')),
 checksum text not null check(checksum ~ '^[0-9a-f]{64}$'),
 mime text not null check(mime in ('image/png','image/jpeg')),
 state text not null default 'pending' check(state in ('pending','ready','retiring')),
 expires timestamptz not null, created_at timestamptz not null default now(),
 unique(tenant_id,session_id,member_id,request_id,kind,checksum),
 foreign key(tenant_id,session_id) references public.coser_native_settings
);
alter table public.coser_native_settings enable row level security;
alter table public.coser_native_photo enable row level security;
revoke all on public.coser_native_settings,public.coser_native_photo from PUBLIC,anon,authenticated,service_role;
create function public.coser_native_photo_reserve(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_sha text,p_mime text,p_exp timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare photo public.coser_native_photo%rowtype; end_at timestamptz;
begin
 if p_t is distinct from 'tuibile' or p_s is null or p_m is null or length(p_m) not between 1 and 160 or p_req is null
 or p_kind is null or p_kind not in ('duo','debut','talent') or p_sha is null or p_sha !~ '^[0-9a-f]{64}$'
 or p_mime is null or p_mime not in ('image/png','image/jpeg') then return null;end if;
 select c.private_until into end_at from public.coser_native_settings c
  where (c.tenant_id,c.session_id)=(p_t,p_s) and c.approved and c.public_enabled for share;
 if not found or p_exp is null or p_exp<=clock_timestamp() or p_exp>end_at then return null;end if;
 insert into public.coser_native_photo as x(tenant_id,session_id,member_id,request_id,kind,checksum,mime,expires)
 values(p_t,p_s,p_m,p_req,p_kind,p_sha,p_mime,p_exp)
 on conflict(tenant_id,session_id,member_id,request_id,kind,checksum) do update set checksum=x.checksum
  where x.mime=excluded.mime and x.state in('ready','pending') and x.expires>clock_timestamp()
 returning * into photo;
 if not found then return null;end if;
 return jsonb_build_object('ref',photo.ref,'state',photo.state);
end $body$;
create function public.coser_native_photo_ready(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_ref uuid,p_sha text)
returns uuid language sql security definer set search_path='' as $body$
 update public.coser_native_photo as x set state='ready'
 where(x.tenant_id,x.session_id,x.member_id,x.request_id,x.kind,x.ref,x.checksum)=(p_t,p_s,p_m,p_req,p_kind,p_ref,p_sha)
 and p_t='tuibile' and x.state in('pending','ready') and x.expires>clock_timestamp()
 and exists(select 1 from public.coser_native_settings c where (c.tenant_id,c.session_id)=(p_t,p_s) and c.approved and c.public_enabled)
 returning x.ref
$body$;
create function public.coser_native_photo_verify(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_ref uuid)
returns uuid language sql security definer set search_path='' as $body$
 select x.ref from public.coser_native_photo x where
 (x.tenant_id,x.session_id,x.member_id,x.request_id,x.kind,x.ref)=(p_t,p_s,p_m,p_req,p_kind,p_ref)
 and p_t='tuibile' and x.state='ready' and x.expires>clock_timestamp()
$body$;
revoke all on function public.coser_native_photo_reserve(text,text,text,uuid,text,text,text,timestamptz),public.coser_native_photo_ready(text,text,text,uuid,text,uuid,text),public.coser_native_photo_verify(text,text,text,uuid,text,uuid) from PUBLIC,anon,authenticated;
grant execute on function public.coser_native_photo_reserve(text,text,text,uuid,text,text,text,timestamptz),public.coser_native_photo_ready(text,text,text,uuid,text,uuid,text),public.coser_native_photo_verify(text,text,text,uuid,text,uuid) to service_role;

create table public.coser_wire_staged_show(
 ref uuid primary key default gen_random_uuid(),t text not null,s text not null,m text not null,
 request_id uuid not null,kind text not null check(kind in ('debut','talent')),hash text not null check(hash ~ '^[0-9a-f]{64}$'),
 photo_ref uuid not null references public.coser_native_photo on delete restrict,
 payload jsonb not null,expires timestamptz not null,
 unique(t,s,m,request_id,kind,hash)
);
create function public.coser_wire_verify_photo(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_ref uuid)
returns uuid language sql security definer set search_path='' as $$
 select public.coser_native_photo_verify(p_t,p_s,p_m,p_req,p_kind,p_ref)
$$;
create function public.coser_wire_stage_show(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_photo uuid,p_hash text,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $f$
declare id uuid;
begin
 if public.coser_wire_verify_photo(p_t,p_s,p_m,p_req,p_kind,p_photo) is null
 or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_payload) is distinct from 'object'
 or length(p_payload::text)>9000 or ((p_payload - 'performer' - 'character' - 'social' - 'photoRef' - 'title' - 'description' - 'duration' - 'needs') <> '{}'::jsonb) then return null;end if;
 insert into public.coser_wire_staged_show as shows(t,s,m,request_id,kind,hash,photo_ref,payload,expires)
 select p_t,p_s,p_m,p_req,p_kind,p_hash,p_photo,p_payload,p.expires
  from public.coser_native_photo p where p.ref=p_photo and p.expires>clock_timestamp() and p.state='ready' for share
 on conflict(t,s,m,request_id,kind,hash) do update set expires=greatest(shows.expires,excluded.expires)
  where shows.photo_ref=excluded.photo_ref and shows.payload=excluded.payload
 returning ref into id;
 return id;
end $f$;
alter table public.coser_wire_staged_show enable row level security;
 revoke all on public.coser_wire_staged_show from PUBLIC,anon,authenticated,service_role;
 revoke all on function public.coser_wire_verify_photo(text,text,text,uuid,text,uuid),public.coser_wire_stage_show(text,text,text,uuid,text,uuid,text,jsonb) from PUBLIC,anon,authenticated;
 grant execute on function public.coser_wire_verify_photo(text,text,text,uuid,text,uuid),public.coser_wire_stage_show(text,text,text,uuid,text,uuid,text,jsonb) to service_role;
-- Isolated team-once intake: apply only to the candidate database after the base schema and photo RPC.

create table public.coser_wire_team_once(
 ref uuid primary key,
 tenant_id text not null check(tenant_id='tuibile'),session_id text not null check(session_id='SES_46f5567c897d42a181d6'),
 member_id text not null,request_id uuid not null,hash text not null check(hash ~ '^[0-9a-f]{64}$'),rule_version text not null,
 optional_photo uuid references public.coser_native_photo on delete set null,
 performance jsonb not null,private_profile jsonb,discard_at timestamptz not null,
 receipt_id uuid,unique(tenant_id,session_id,member_id,request_id,hash),
 foreign key(tenant_id,session_id,receipt_id,member_id) references public.coser_receipt(tenant_id,session_id,id,member_id)
);
alter table public.coser_wire_team_once enable row level security;
revoke all on public.coser_wire_team_once from PUBLIC,anon,authenticated,service_role;
create function public.coser_wire_team_once_stage(t text,s text,m text,req uuid,h text,v text,r uuid,p jsonb,pr jsonb,expiry timestamptz,photo uuid)
returns uuid language plpgsql security definer set search_path='' as $body$
declare result uuid;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' or m is null or length(m) not between 1 and 160 or req is null
 or nullif(v,'') is null or r is null or length(p::text)>12000 or length(pr::text)>24000 or jsonb_typeof(pr) is distinct from 'object'
 or not (pr ?& array['keyId','expiry','iv','cipher']) or (pr-array['keyId','expiry','iv','cipher'])<>'{}'::jsonb
 or jsonb_typeof(p) is distinct from 'object' or (p-array['performance','intro','workType','times','props','audio','propsDetail','audioDetail','photoMode','photoExpected'])<>'{}'::jsonb
 or expiry is null or expiry<=clock_timestamp() or
 (photo is not null and public.coser_wire_verify_photo(t,s,m,req,'duo',photo) is null) then return null;end if;
 insert into public.coser_wire_team_once as x(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,optional_photo,performance,private_profile,discard_at)
 values(r,t,s,m,req,h,v,photo,p,pr,expiry)
 on conflict(tenant_id,session_id,member_id,request_id,hash) do update set hash=x.hash
  where (x.receipt_id is not null or x.discard_at>clock_timestamp()) and x.performance=excluded.performance
  and x.rule_version=excluded.rule_version and x.optional_photo is not distinct from excluded.optional_photo
 returning ref into result;
 return result;
end $body$;
create function public.coser_wire_team_once_submit(t text,s text,m text,req uuid,h text,entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare team public.coser_wire_team_once%rowtype; saved jsonb; rid uuid; k text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then return jsonb_build_object('ok',false,'code','scope');end if;
 if not exists(select 1 from public.coser_native_settings cs where(cs.tenant_id,cs.session_id)=(t,s)
  and cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() for share) then
   return jsonb_build_object('ok',false,'code','closed');
 end if;
 for k in select keys from jsonb_object_keys(entries) keys where keys in ('debut','talent') loop
  if not exists(select 1 from public.coser_wire_staged_show x
    where (x.t,x.s,x.m,x.request_id,x.kind,x.hash,x.ref)=($1,$2,$3,req,k,h,(entries->k->>'protected_ref')::uuid)
    and public.coser_native_photo_verify($1,$2,$3,req,k,x.photo_ref) is not null) then
    return jsonb_build_object('ok',false,'code','photo','kind',k);
  end if;
 end loop;
 if entries?'duo' then
  select * into team from public.coser_wire_team_once x where(x.tenant_id,x.session_id,x.member_id,x.request_id,x.hash,x.ref)=
   (t,s,m,req,h,(entries->'duo'->>'protected_ref')::uuid) and x.rule_version=entries->'duo'->>'rule_version' for update;
  if not found or (team.receipt_id is null and (team.discard_at<=clock_timestamp() or team.private_profile is null or
   (team.performance->>'photoMode'='now' and (team.optional_photo is null or public.coser_wire_verify_photo(t,s,m,req,'duo',team.optional_photo) is null))))then
   return jsonb_build_object('ok',false,'code','team');
  end if;
 end if;
 saved:=public.coser_receive(t,s,m,req,h,entries);
 if not (entries?'duo') or not coalesce((saved->>'ok')::boolean,false) then return saved;end if;
 rid:=(saved->>'receipt')::uuid;
 if team.receipt_id is not null and team.receipt_id is distinct from rid then raise exception using errcode='P2B05';end if;
 update public.coser_wire_team_once x set receipt_id=rid where x.ref=team.ref;
 return saved;
exception when sqlstate 'P2B05' then return jsonb_build_object('ok',false,'code','team');
end $body$;
revoke all on function public.coser_receive(text,text,text,uuid,text,jsonb) from service_role;
revoke all on function public.coser_wire_team_once_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamptz,uuid),
 public.coser_wire_team_once_submit(text,text,text,uuid,text,jsonb) from PUBLIC,anon,authenticated;
grant execute on function public.coser_wire_team_once_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamptz,uuid),
 public.coser_wire_team_once_submit(text,text,text,uuid,text,jsonb) to service_role;



create or replace function public.coser_wire_public_settings(t text,s text) returns jsonb
 language sql security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(o.kind,jsonb_build_object(
   'open',cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() and cfg.accepting and o.accepting and clock_timestamp()>=cfg.start_at and clock_timestamp()<cfg.end_at,
   'limit',o.capacity,'rule',o.rule_text,'version',o.rule_version,'used',(select count(*) from public.coser_entry e
     where e.tenant_id=o.tenant_id and e.session_id=o.session_id and e.kind=o.kind and e.status in ('pending','supplement','accepted'))
 )), '{}'::jsonb) from public.coser_event_config cfg join public.coser_event_option o using(tenant_id,session_id)
 join public.coser_native_settings cs using(tenant_id,session_id)
 where cfg.tenant_id=$1 and cfg.session_id=$2 and $1='tuibile' and $2='SES_46f5567c897d42a181d6';
 $$;
-- Isolated smoke-test query. Names are decrypted by the authorized Worker only.

create table public.coser_wire_door_read_audit(
 tenant_id text not null,session_id text not null,receipt_id uuid not null,
 actor text not null,seen_at timestamptz default now(),
 foreign key(tenant_id,session_id,receipt_id) references public.coser_receipt(tenant_id,session_id,id) on delete cascade
);
alter table public.coser_wire_door_read_audit enable row level security;
revoke all on public.coser_wire_door_read_audit from PUBLIC,anon,authenticated,service_role;
create function public.coser_wire_door_read_envelope(t text,s text,r uuid,a text)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare team public.coser_wire_team_once%rowtype;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' or r is null or a is null or length(a) not between 1 and 160 then return null;end if;
 select x.* into team from public.coser_wire_team_once x join public.coser_entry e
  on(e.tenant_id,e.session_id,e.receipt_id,e.kind,e.protected_ref)=(x.tenant_id,x.session_id,x.receipt_id,'duo',x.ref)
  where (x.tenant_id,x.session_id,x.receipt_id)=(t,s,r) and e.status='accepted' and x.discard_at>clock_timestamp() and x.private_profile is not null for share of x,e;
 if not found then return null;end if;
 insert into public.coser_wire_door_read_audit(tenant_id,session_id,receipt_id,actor) values(t,s,r,a);
 return jsonb_build_object('record',team.private_profile,'memberId',team.member_id,'requestId',team.request_id,'ref',team.ref,'version',team.rule_version);
end $body$;
revoke all on function public.coser_wire_door_read_envelope(text,text,uuid,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_wire_door_read_envelope(text,text,uuid,text) to service_role;

-- Isolated candidate staff projections; role scope is checked by original Worker.

create function public.coser_wire_staff_roster(p_t text,p_s text,p_onsite boolean) returns jsonb
language sql security definer set search_path='' as $f$
 select jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
 'receipt',r.id,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary,
 'stageOrder',e.stage_order,'checkedInAt',e.checked_in_at,'sequence',e.sequence
 ) order by r.created_at desc,r.id,e.kind),'[]'::jsonb))
 from public.coser_receipt r join (
 select entry.*, (row_number() over(order by rec.created_at,rec.id,entry.kind))::int as sequence
 from public.coser_entry entry join public.coser_receipt rec
 on (entry.tenant_id,entry.session_id,entry.receipt_id,entry.member_id)=(rec.tenant_id,rec.session_id,rec.id,rec.member_id)
 where entry.tenant_id=p_t and entry.session_id=p_s
) e ON (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 where r.tenant_id=p_t and r.session_id=p_s and p_t='tuibile'
 and p_s='SES_46f5567c897d42a181d6' and p_onsite is not null
 and (not p_onsite or e.status='accepted');
$f$;
revoke all on function public.coser_wire_staff_roster(text,text,boolean) from public,anon,authenticated;
grant execute on function public.coser_wire_staff_roster(text,text,boolean) to service_role;

-- Isolated forward migration. No document fields; flags record a physical check, never identity data.

alter table public.coser_entry add column door_a_verified boolean not null default false,add column door_b_verified boolean not null default false;
-- Stage safely on historical rows. If any old duo check-ins exist, stop instead of inventing flags or dropping check-ins.
alter table public.coser_entry add constraint coser_duo_door_gate
 check(kind<>'duo' or checked_in_at is null or (door_a_verified and door_b_verified));
create function public.coser_clear_duo_door_when_not_accepted() returns trigger
language plpgsql set search_path='' as $f$
begin
 if new.kind='duo' and new.status<>'accepted' then
  new.door_a_verified=false;new.door_b_verified=false;
 end if;
 return new;
end $f$;
create trigger coser_clear_duo_door_when_not_accepted before update of status on public.coser_entry for each row execute function public.coser_clear_duo_door_when_not_accepted();
create function public.coser_duo_door_confirm(p_tenant text,p_session text,p_receipt uuid,p_player int,p_verified bool)
returns jsonb language plpgsql security definer set search_path='' as $f$
begin
 if p_tenant is distinct from 'tuibile' or p_session is distinct from 'SES_46f5567c897d42a181d6' or p_player is null or p_player not in (1,2) or p_verified is null then
  return jsonb_build_object('ok',false,'code','scope');
 end if;
 update public.coser_entry set
  door_a_verified=case when p_player=1 then p_verified else door_a_verified end,
  door_b_verified=case when p_player=2 then p_verified else door_b_verified end,
  checked_in_at=case when not p_verified then null else checked_in_at end
 where tenant_id=p_tenant and session_id=p_session and receipt_id=p_receipt and kind='duo' and status='accepted';
 return case when found then jsonb_build_object('ok',true) else jsonb_build_object('ok',false,'code','missing') end;
end $f$;
revoke all on function public.coser_duo_door_confirm(text,text,uuid,int,bool) from public,anon,authenticated;
grant execute on function public.coser_duo_door_confirm(text,text,uuid,int,bool) to service_role;
-- Convert direct or stale requests into a normal error, while preserving the existing staged/show RPC.
alter function public.coser_update_stage_or_checkin(text,text,uuid,text,text,int,bool) rename to coser_update_stage_or_checkin_baseline;
revoke all on function public.coser_update_stage_or_checkin_baseline(text,text,uuid,text,text,int,bool) from public,anon,authenticated,service_role;
create function public.coser_update_stage_or_checkin(p_tenant text,p_session text,p_receipt uuid,p_kind text,p_action text,p_order int,p_checked bool)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare violated text;
begin
 return public.coser_update_stage_or_checkin_baseline(p_tenant,p_session,p_receipt,p_kind,p_action,p_order,p_checked);
exception when check_violation then
 get stacked diagnostics violated=CONSTRAINT_NAME;
 if violated='coser_duo_door_gate' then return jsonb_build_object('ok',false,'code','duo_door_required');end if;
 raise;
end $f$;
revoke all on function public.coser_update_stage_or_checkin(text,text,uuid,text,text,int,bool) from public,anon,authenticated;
grant execute on function public.coser_update_stage_or_checkin(text,text,uuid,text,text,int,bool) to service_role;
create function public.coser_duo_door_roster(p_t text,p_s text) returns jsonb
language sql security definer set search_path='' as $f$
 select jsonb_build_object('duoDoors',coalesce(jsonb_object_agg(e.receipt_id,jsonb_build_object('player1Verified',e.door_a_verified,'player2Verified',e.door_b_verified)),'{}'::jsonb))
 from public.coser_entry e
 where p_t='tuibile' and p_s='SES_46f5567c897d42a181d6' and e.tenant_id=p_t and e.session_id=p_s and e.kind='duo' and e.status='accepted';
$f$;
revoke all on function public.coser_duo_door_roster(text,text) from public,anon,authenticated;
grant execute on function public.coser_duo_door_roster(text,text) to service_role;


create table public.coser_photo_review_audit (
 tenant_id text not null, session_id text not null, receipt_id uuid not null,
 kind text not null check (kind in ('duo','debut','talent')),
 actor_id text not null, opened_at timestamptz not null default clock_timestamp()
);
alter table public.coser_photo_review_audit enable row level security;
revoke all on public.coser_photo_review_audit from PUBLIC,anon,authenticated,service_role;
create function public.coser_review_open_photo(t text,s text,r uuid,k text,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare target public.coser_native_photo%rowtype;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or k is null or k not in ('duo','talent','debut') or a is null or length(a) not between 1 and 160 then return null;end if;
 select p.* into target from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,e.protected_ref)
 join public.coser_native_photo p on (p.tenant_id,p.session_id,p.member_id,p.request_id,p.kind,p.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,coalesce(team.optional_photo,show.photo_ref))
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,$4) and e.status in ('pending','supplement','accepted') and p.state='ready' and p.expires>clock_timestamp();
 if not found then return null;end if;
 insert into public.coser_photo_review_audit(tenant_id,session_id,receipt_id,kind,actor_id) values($1,$2,$3,$4,$5);
 return jsonb_build_object('ref',target.ref,'checksum',target.checksum,'mime',target.mime);
end $f$;
revoke all on function public.coser_review_open_photo(text,text,uuid,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_review_open_photo(text,text,uuid,text,text) to service_role;


alter table public.coser_native_photo add column removed_at timestamptz;
create index coser_native_photo_retire_pending on public.coser_native_photo (tenant_id,session_id,expires,ref) where removed_at is null;
-- A bounded claim only covers the three-item experience bucket and never removes any report or registration.
create function public.coser_expired_photo_claim(t text,s text,qty integer)
returns setof uuid language sql security definer set search_path='' as $$
 with pick as (
  select p.ref from public.coser_native_photo p
  where p.tenant_id=$1 and p.session_id=$2 and $1='tuibile' and $2='SES_46f5567c897d42a181d6'
   and p.expires<=clock_timestamp() and p.removed_at is null
  order by p.expires,p.ref limit least(25,greatest(coalesce($3,0),0)) for update skip locked
 ) update public.coser_native_photo p set state='retiring' from pick where p.ref=pick.ref returning p.ref
$$;
create function public.coser_expired_photo_removed(t text,s text,r uuid)
returns uuid language sql security definer set search_path='' as $$
 update public.coser_native_photo p set removed_at=coalesce(p.removed_at,clock_timestamp())
 where p.tenant_id=$1 and p.session_id=$2 and p.ref=$3 and $1='tuibile' and $2='SES_46f5567c897d42a181d6'
  and p.expires<=clock_timestamp() and p.state='retiring' returning p.ref
$$;
revoke all on function public.coser_expired_photo_claim(text,text,integer),public.coser_expired_photo_removed(text,text,uuid) from PUBLIC,anon,authenticated;
grant execute on function public.coser_expired_photo_claim(text,text,integer),public.coser_expired_photo_removed(text,text,uuid) to service_role;

-- Additive, for the closed Coser release only. Never authorizes public intake.

alter table public.coser_event_config add column if not exists settings_revision uuid not null default pg_catalog.gen_random_uuid();

create function public.coser_organizer_settings_read(p_t text,p_s text)
returns jsonb language sql security invoker set search_path='' as $$
select jsonb_build_object('ok',true,'revision',c.settings_revision,'accepting',c.accepting,
 'startAt',c.start_at,'endAt',c.end_at,'options',
 (select coalesce(jsonb_object_agg(o.kind,jsonb_build_object('capacity',o.capacity,'accepting',o.accepting,'rule',o.rule_text)), '{}'::jsonb)
 from public.coser_event_option o where o.tenant_id=c.tenant_id and o.session_id=c.session_id))
from public.coser_event_config c
where c.tenant_id=p_t and c.session_id=p_s and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6';
$$;

create function public.coser_organizer_settings_save(
 p_t text,p_s text,p_revision uuid,p_accepting boolean,p_start timestamptz,p_end timestamptz,p_options jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.coser_event_config%rowtype; o public.coser_event_option%rowtype;
 k text; q jsonb; cap integer; used_count bigint; allow_item boolean; rules text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
  or p_revision is null or p_accepting is null or p_options is null or jsonb_typeof(p_options)<>'object'
  or not p_options ?& array['debut','talent','duo'] or (p_options-'debut'-'talent'-'duo')<>'{}'::jsonb
  or (p_start is null)<>(p_end is null) or (p_start is not null and (not isfinite(p_start) or not isfinite(p_end) or p_start>=p_end))
  or (p_accepting and (p_start is null or p_end<=clock_timestamp())) then
  return jsonb_build_object('ok',false,'code','invalid');
 end if;
 select * into c from public.coser_event_config where tenant_id=p_t and session_id=p_s for update;
 if not found then return jsonb_build_object('ok',false,'code','missing'); end if;
 if c.settings_revision<>p_revision then return jsonb_build_object('ok',false,'code','stale'); end if;

 -- Match the intake lock order: first config, then option rows; validate every option before writing any.
 foreach k in array array['debut','talent','duo'] loop
  q:=p_options->k;
  if jsonb_typeof(q) is distinct from 'object' or not q ?& array['accepting','capacity','rule']
    or (q-'accepting'-'capacity'-'rule')<>'{}'::jsonb or jsonb_typeof(q->'accepting') is distinct from 'boolean'
    or jsonb_typeof(q->'rule') not in ('null','string') or jsonb_typeof(q->'capacity') not in ('null','number')
    or (q->>'capacity' is not null and q->>'capacity' !~ '^[1-9][0-9]{0,4}$') then
    return jsonb_build_object('ok',false,'code','invalid','kind',k);
  end if;
  cap:=(q->>'capacity')::integer;
  allow_item:=(q->>'accepting')::boolean;
  rules:=nullif(btrim(q->>'rule'),'');
  if cap>10000 or length(rules)>50000 or (allow_item and (cap is null or rules is null)) then
    return jsonb_build_object('ok',false,'code','invalid','kind',k);
  end if;
  select * into o from public.coser_event_option where tenant_id=p_t and session_id=p_s and kind=k for update;
  if not found then return jsonb_build_object('ok',false,'code','missing','kind',k); end if;
  select count(*) into used_count from public.coser_entry
    where tenant_id=p_t and session_id=p_s and kind=k and status in ('pending','supplement','accepted');
  if used_count>coalesce(cap,0) then return jsonb_build_object('ok',false,'code','capacity-used','kind',k,'used',used_count); end if;
 end loop;

 foreach k in array array['debut','talent','duo'] loop
  q:=p_options->k;
  rules:=nullif(btrim(q->>'rule'),'');
  update public.coser_event_option set accepting=(q->>'accepting')::boolean,capacity=(q->>'capacity')::integer,
   rule_version=case when rules is null then null when rule_text is distinct from rules or rule_version is null then pg_catalog.gen_random_uuid()::text else rule_version end,
   rule_text=rules
  where tenant_id=p_t and session_id=p_s and kind=k;
 end loop;
 update public.coser_event_config set accepting=p_accepting,start_at=p_start,end_at=p_end,settings_revision=pg_catalog.gen_random_uuid()
  where tenant_id=p_t and session_id=p_s;
 return public.coser_organizer_settings_read(p_t,p_s);
end
$$;
revoke all on function public.coser_organizer_settings_read(text,text) from public,anon,authenticated;
revoke all on function public.coser_organizer_settings_save(text,text,uuid,boolean,timestamptz,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.coser_organizer_settings_read(text,text) to service_role;
grant execute on function public.coser_organizer_settings_save(text,text,uuid,boolean,timestamptz,timestamptz,jsonb) to service_role;


insert into public.coser_event_config (tenant_id,session_id,accepting)
 values ('tuibile','SES_46f5567c897d42a181d6',false);
insert into public.coser_event_option (tenant_id,session_id,kind,accepting)
 select 'tuibile','SES_46f5567c897d42a181d6',k,false from unnest(array['debut','talent','duo']) as k;
do $confirm_closed$
begin
 if (select count(*) from public.coser_event_option where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6' and not accepting and capacity is null)<>3
  or exists (select 1 from public.coser_native_settings)
  or exists (select 1 from public.coser_receipt)
  or public.coser_wire_public_settings('tuibile','SES_46f5567c897d42a181d6') is distinct from '{}'::jsonb then
  raise exception 'Closed intake baseline not confirmed';
 end if;
end $confirm_closed$;
commit;
