-- SYNTHETIC FIVE-KIND EXTENSION of tracked three-kind fixture. Not production and not an active source claim.
-- Synthetic fixtures for dependencies not under test. Actual tracked SQL fragments are copied verbatim below.
create table public.coser_native_photo(ref uuid primary key);
create table public.coser_native_settings(tenant_id text,session_id text,approved boolean,public_enabled boolean,private_until timestamptz);
create table public.coser_wire_staged_show(t text,s text,m text,request_id uuid,kind text,hash text,ref uuid,photo_ref uuid);
create function public.coser_native_photo_verify(text,text,text,uuid,text,uuid) returns uuid language sql as $$select $6$$;
create function public.coser_wire_verify_photo(text,text,text,uuid,text,uuid) returns uuid language sql as $$select $6$$;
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
 kind text not null check(kind in ('solo','duo','talent','debut','photographer')),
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
  if k not in ('solo','duo','talent','debut','photographer') or jsonb_typeof(record) is distinct from 'object'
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