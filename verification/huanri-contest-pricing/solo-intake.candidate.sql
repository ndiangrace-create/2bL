-- Run after pricing-receive in isolation only. Force both activation flags off during migration.
begin;
set local lock_timeout='3s';
alter table public.coser_event_option drop constraint coser_event_option_kind_check;
alter table public.coser_event_option add constraint coser_event_option_kind_check check(kind in ('duo','solo','talent','debut','photographer'));
alter table public.coser_wire_staged_show drop constraint coser_wire_staged_show_kind_check;
alter table public.coser_wire_staged_show add constraint coser_wire_staged_show_kind_check check(kind in ('solo','talent','debut','photographer'));
alter table public.coser_wire_staged_show add column solo_private_profile jsonb;
alter table public.coser_photo_review_audit drop constraint coser_photo_review_audit_kind_check;
alter table public.coser_photo_review_audit add constraint coser_photo_review_audit_kind_check check(kind in ('duo','solo','talent','debut','photographer'));
insert into public.coser_event_option(tenant_id,session_id,kind,accepting,display_name)
select cfg.tenant_id,cfg.session_id,'solo',false,'幻日祭 Coser 全國賽｜單人組' from public.coser_event_config cfg
where (cfg.tenant_id,cfg.session_id)=('tuibile','SES_46f5567c897d42a181d6') on conflict do nothing;

create function public.coser_stage_solo_protected(p_t text,p_s text,p_m text,p_req uuid,p_hash text,p_payload jsonb,p_private jsonb,p_exp timestamptz)
returns uuid language plpgsql security definer set search_path='' as $f$
declare target_exp timestamptz; result uuid;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
 or public.coser_photo_link_ready(p_t,p_s) is not true or p_m is null or length(p_m) not between 1 and 160 or p_req is null
 or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_payload) is distinct from 'object'
 or (p_payload-array['performance','intro','work','character','stageName','externalPhotoUrl'])<>'{}'::jsonb
 or length(p_payload::text)>10000 or not public.coser_photo_link_valid(p_payload->>'externalPhotoUrl')
 or jsonb_typeof(p_private) is distinct from 'object' or length(p_private::text)>10000
 or not p_private ?& array['keyId','expiry','iv','cipher'] or (p_private-array['keyId','expiry','iv','cipher'])<>'{}'::jsonb
 or p_exp is null or p_exp<=clock_timestamp() then return null;end if;
 select least(cs.private_until,p_exp) into target_exp from public.coser_native_settings cs
 where (cs.tenant_id,cs.session_id)=(p_t,p_s) and cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() for share;
 if target_exp is null then return null;end if;
 insert into public.coser_wire_staged_show as x(t,s,m,request_id,kind,hash,photo_ref,payload,expires,solo_private_profile)
 values(p_t,p_s,p_m,p_req,'solo',p_hash,null,p_payload,target_exp,p_private)
 on conflict(t,s,m,request_id,kind,hash) do update set expires=x.expires
 where x.payload=excluded.payload and x.solo_private_profile is not null and x.expires>clock_timestamp()
 returning ref into result;
 return result;
end $f$;
revoke all on function public.coser_stage_solo_protected(text,text,text,uuid,text,jsonb,jsonb,timestamptz) from PUBLIC,anon,authenticated;
grant execute on function public.coser_stage_solo_protected(text,text,text,uuid,text,jsonb,jsonb,timestamptz) to service_role;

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
  if k not in ('duo','solo','talent','debut','photographer') or jsonb_typeof(record) is distinct from 'object'
    or coalesce(length(record->>'summary'),0) not between 1 and 1000
    or coalesce(record->>'protected_ref','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or (k='duo' and coalesce(record->>'duo_pair_hmac','') !~ '^[0-9a-f]{64}$')
    or (k='solo' and (not cfg.contest_pricing_live or record?'performer_member_id'))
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
create or replace function public.coser_team_once_submit_core(t text,s text,m text,req uuid,h text,entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare team public.coser_wire_team_once%rowtype; saved jsonb; rid uuid; k text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then return jsonb_build_object('ok',false,'code','scope');end if;
 if not exists(select 1 from public.coser_native_settings cs where(cs.tenant_id,cs.session_id)=(t,s)
  and cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() for share) then
   return jsonb_build_object('ok',false,'code','closed');
 end if;
 if entries?'photographer' then
  perform 1 from public.coser_event_config cfg where (cfg.tenant_id,cfg.session_id)=(t,s) for update;
  if not exists(select 1 from public.coser_wire_staged_show x
   join public.coser_event_option co on (co.tenant_id,co.session_id,co.kind)=(x.t,x.s,x.kind)
   where (x.t,x.s,x.m,x.request_id,x.kind,x.hash,x.ref)=($1,$2,$3,req,'photographer',h,(entries->'photographer'->>'protected_ref')::uuid)
   and co.available_dates @> (x.payload->'availability')) and
   not exists(select 1 from public.coser_receipt old where (old.tenant_id,old.session_id,old.member_id,old.request_id,old.hmac)=(t,s,m,req,h))
   then return jsonb_build_object('ok',false,'code','invalid','kind','photographer');end if;
 end if;
 for k in select keys from jsonb_object_keys(entries) keys where keys in ('solo','debut','talent','photographer') loop
  if not exists(select 1 from public.coser_wire_staged_show x
    where (x.t,x.s,x.m,x.request_id,x.kind,x.hash,x.ref)=($1,$2,$3,req,k,h,(entries->k->>'protected_ref')::uuid)
    and (k<>'solo' or x.solo_private_profile is not null)
    and ((x.photo_ref is not null and public.coser_native_photo_verify($1,$2,$3,req,k,x.photo_ref) is not null)
      or (x.photo_ref is null and x.expires>clock_timestamp() and public.coser_photo_link_valid(x.payload->>'externalPhotoUrl')))) then
    return jsonb_build_object('ok',false,'code','photo','kind',k);
  end if;
 end loop;
 if entries?'duo' then
  select * into team from public.coser_wire_team_once x where(x.tenant_id,x.session_id,x.member_id,x.request_id,x.hash,x.ref)=
   (t,s,m,req,h,(entries->'duo'->>'protected_ref')::uuid) and x.rule_version=entries->'duo'->>'rule_version' for update;
  if not found or (team.receipt_id is null and (team.discard_at<=clock_timestamp() or team.private_profile is null or
   (team.performance->>'photoMode'='now' and (not public.coser_photo_link_valid(team.performance->>'externalPhotoUrl') and
     (team.optional_photo is null or public.coser_wire_verify_photo(t,s,m,req,'duo',team.optional_photo) is null)))))then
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
create or replace function public.coser_organizer_settings_save(
 p_t text,p_s text,p_revision uuid,p_accepting boolean,p_start timestamptz,p_end timestamptz,p_options jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.coser_event_config%rowtype; o public.coser_event_option%rowtype;
 k text; q jsonb; cap integer; used_count bigint; allow_item boolean; rules text; display_name_in text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
  or p_revision is null or p_accepting is null or p_options is null or jsonb_typeof(p_options)<>'object'
  or not p_options ?& array['debut','talent','duo'] or (p_options-'debut'-'talent'-'duo'-'photographer'-'solo')<>'{}'::jsonb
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
 foreach k in array (array['debut','talent','duo'] || case when p_options?'solo' then array['solo'] else '{}'::text[] end || case when p_options ? 'photographer' then array['photographer'] else '{}'::text[] end) loop
  q:=p_options->k;
  if jsonb_typeof(q) is distinct from 'object' or not q ?& array['accepting','capacity','rule']
    or (q-'accepting'-'capacity'-'rule'-'displayName'-'availableDates')<>'{}'::jsonb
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
  if (q?'availableDates' and (k<>'photographer' or not public.coser_valid_available_dates(q->'availableDates')))
   or (k='photographer' and allow_item and coalesce(q->'availableDates',o.available_dates)='[]'::jsonb) then
    return jsonb_build_object('ok',false,'code','invalid','kind',k);
  end if;
  select count(*) into used_count from public.coser_entry
    where tenant_id=p_t and session_id=p_s and kind=k and status in ('pending','supplement','accepted');
  if cap is not null and used_count>cap then return jsonb_build_object('ok',false,'code','capacity-used','kind',k,'used',used_count); end if;
 end loop;

 foreach k in array (array['debut','talent','duo'] || case when p_options?'solo' then array['solo'] else '{}'::text[] end || case when p_options ? 'photographer' then array['photographer'] else '{}'::text[] end) loop
  q:=p_options->k;
  rules:=nullif(btrim(q->>'rule'),'');
  update public.coser_event_option set accepting=(q->>'accepting')::boolean,capacity=(q->>'capacity')::integer,
   rule_version=case when rules is null then null when rule_text is distinct from rules or rule_version is null then pg_catalog.gen_random_uuid()::text else rule_version end,
   rule_text=rules,
   available_dates=case when k='photographer' and q?'availableDates' then q->'availableDates' else available_dates end,
   display_name=case when q ? 'displayName' then nullif(btrim(q->>'displayName'),'') else display_name end
  where tenant_id=p_t and session_id=p_s and kind=k;
 end loop;
 update public.coser_event_config set accepting=p_accepting,start_at=p_start,end_at=p_end,settings_revision=pg_catalog.gen_random_uuid()
  where tenant_id=p_t and session_id=p_s;
 return public.coser_organizer_settings_read(p_t,p_s);
end
$$;
commit;
