-- Optional intake limits and organizer-controlled labels. No data updates or launch.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
do $migration$
declare gate_constraint name; option_constraint name;
begin
 select conname into strict gate_constraint from pg_catalog.pg_constraint
 where conrelid='public.coser_event_config'::regclass and contype='c'
   and pg_get_constraintdef(oid) like '%NOT accepting%' and pg_get_constraintdef(oid) like '%start_at IS NOT NULL%' and pg_get_constraintdef(oid) like '%end_at IS NOT NULL%';
 select conname into strict option_constraint from pg_catalog.pg_constraint
 where conrelid='public.coser_event_option'::regclass and contype='c'
   and pg_get_constraintdef(oid) like '%NOT accepting%' and pg_get_constraintdef(oid) like '%capacity IS NOT NULL%' and pg_get_constraintdef(oid) like '%rule_version IS NOT NULL%';
 execute format('alter table public.coser_event_config drop constraint %I',gate_constraint);
 execute format('alter table public.coser_event_option drop constraint %I',option_constraint);
end
$migration$;
alter table public.coser_event_config add constraint coser_event_config_date_order
 check ((start_at is null or isfinite(start_at)) and (end_at is null or isfinite(end_at))
   and (start_at is null or end_at is null or end_at>start_at));
alter table public.coser_event_option add column display_name text;
alter table public.coser_event_option add constraint coser_event_option_display_name_guard
 check(display_name is null or (length(display_name) between 1 and 120 and display_name !~ '[[:cntrl:]]'));
alter table public.coser_event_option add constraint coser_event_option_rules_if_open
 check(not accepting or (rule_version is not null and rule_text is not null));
-- Rules and row locks remain authoritative; only absent bounds mean “not capped”.
create or replace function public.coser_receive(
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
 if not cfg.accepting or not ((cfg.start_at is null or clock_timestamp()>=cfg.start_at) and (cfg.end_at is null or clock_timestamp()<cfg.end_at)) then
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
  if opt.capacity is not null and n>=opt.capacity then return jsonb_build_object('ok',false,'code','capacity','kind',k); end if;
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

create or replace function public.coser_review(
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
  if cap is not null and cap<=(select count(*) from public.coser_entry e where e.tenant_id=p_tenant and e.session_id=p_session and e.kind=p_kind and e.status in ('pending','supplement','accepted')) then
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

create or replace function public.coser_wire_public_settings(t text,s text) returns jsonb
 language sql security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(o.kind,jsonb_build_object(
   'open',cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() and cfg.accepting and o.accepting and (cfg.start_at is null or clock_timestamp()>=cfg.start_at) and (cfg.end_at is null or clock_timestamp()<cfg.end_at),
   'limit',o.capacity,'displayName',o.display_name,'rule',o.rule_text,'version',o.rule_version,'used',(select count(*) from public.coser_entry e
     where e.tenant_id=o.tenant_id and e.session_id=o.session_id and e.kind=o.kind and e.status in ('pending','supplement','accepted'))
 )), '{}'::jsonb) from public.coser_event_config cfg join public.coser_event_option o using(tenant_id,session_id)
 join public.coser_native_settings cs using(tenant_id,session_id)
 where cfg.tenant_id=$1 and cfg.session_id=$2 and $1='tuibile' and $2='SES_46f5567c897d42a181d6';
 $$;

create or replace function public.coser_organizer_settings_read(p_t text,p_s text)
returns jsonb language sql security invoker set search_path='' as $$
select jsonb_build_object('ok',true,'revision',c.settings_revision,'accepting',c.accepting,
 'startAt',c.start_at,'endAt',c.end_at,'options',
 (select coalesce(jsonb_object_agg(o.kind,jsonb_build_object('capacity',o.capacity,'displayName',o.display_name,'accepting',o.accepting,'rule',o.rule_text)), '{}'::jsonb)
 from public.coser_event_option o where o.tenant_id=c.tenant_id and o.session_id=c.session_id))
from public.coser_event_config c
where c.tenant_id=p_t and c.session_id=p_s and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6';
$$;

create or replace function public.coser_organizer_settings_save(
 p_t text,p_s text,p_revision uuid,p_accepting boolean,p_start timestamptz,p_end timestamptz,p_options jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.coser_event_config%rowtype; o public.coser_event_option%rowtype;
 k text; q jsonb; cap integer; used_count bigint; allow_item boolean; rules text; display_name_in text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
  or p_revision is null or p_accepting is null or p_options is null or jsonb_typeof(p_options)<>'object'
  or not p_options ?& array['debut','talent','duo'] or (p_options-'debut'-'talent'-'duo')<>'{}'::jsonb
  or (p_start is not null and not isfinite(p_start))
  or (p_end is not null and not isfinite(p_end))
  or (p_start is not null and p_end is not null and p_start>=p_end)
  or (p_accepting and p_end is not null and p_end<=clock_timestamp()) then
  return jsonb_build_object('ok',false,'code','invalid');
 end if;
 select * into c from public.coser_event_config where tenant_id=p_t and session_id=p_s for update;
 if not found then return jsonb_build_object('ok',false,'code','missing'); end if;
 if c.settings_revision<>p_revision then return jsonb_build_object('ok',false,'code','stale'); end if;

 -- Match the intake lock order: first config, then option rows; validate every option before writing any.
 foreach k in array array['debut','talent','duo'] loop
  q:=p_options->k;
  if jsonb_typeof(q) is distinct from 'object' or not q ?& array['accepting','capacity','rule']
    or (q-'accepting'-'capacity'-'rule'-'displayName')<>'{}'::jsonb
    or (q ? 'displayName' and jsonb_typeof(q->'displayName') not in ('null','string')) or jsonb_typeof(q->'accepting') is distinct from 'boolean'
    or jsonb_typeof(q->'rule') not in ('null','string') or jsonb_typeof(q->'capacity') not in ('null','number')
    or (q->>'capacity' is not null and q->>'capacity' !~ '^[1-9][0-9]{0,4}$') then
    return jsonb_build_object('ok',false,'code','invalid','kind',k);
  end if;
  cap:=(q->>'capacity')::integer;
  allow_item:=(q->>'accepting')::boolean;
  rules:=nullif(btrim(q->>'rule'),'');
  display_name_in:=nullif(btrim(q->>'displayName'),'');
  if cap>10000 or length(rules)>50000 or (allow_item and rules is null)
    or length(display_name_in)>120 or display_name_in ~ '[[:cntrl:]]' then
    return jsonb_build_object('ok',false,'code','invalid','kind',k);
  end if;
  select * into o from public.coser_event_option where tenant_id=p_t and session_id=p_s and kind=k for update;
  if not found then return jsonb_build_object('ok',false,'code','missing','kind',k); end if;
  select count(*) into used_count from public.coser_entry
    where tenant_id=p_t and session_id=p_s and kind=k and status in ('pending','supplement','accepted');
  if cap is not null and used_count>cap then return jsonb_build_object('ok',false,'code','capacity-used','kind',k,'used',used_count); end if;
 end loop;

 foreach k in array array['debut','talent','duo'] loop
  q:=p_options->k;
  rules:=nullif(btrim(q->>'rule'),'');
  update public.coser_event_option set accepting=(q->>'accepting')::boolean,capacity=(q->>'capacity')::integer,
   rule_version=case when rules is null then null when rule_text is distinct from rules or rule_version is null then pg_catalog.gen_random_uuid()::text else rule_version end,
   rule_text=rules,
   display_name=case when q ? 'displayName' then nullif(btrim(q->>'displayName'),'') else display_name end
  where tenant_id=p_t and session_id=p_s and kind=k;
 end loop;
 update public.coser_event_config set accepting=p_accepting,start_at=p_start,end_at=p_end,settings_revision=pg_catalog.gen_random_uuid()
  where tenant_id=p_t and session_id=p_s;
 return public.coser_organizer_settings_read(p_t,p_s);
end
$$;
commit;
