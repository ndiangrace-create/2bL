-- PREVIEW ONLY: deliberately rolls back the entire migration.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
do $guard$
declare checked text;
begin
 if not exists(select 1 from public.sessions where tenant_id='tuibile' and id='SES_46f5567c897d42a181d6' and type in ('體驗活動','活動報名')) then
   raise exception 'Target session type does not match';
 end if;
 for checked in
  select prior.proname from
  (values ('coser_organizer_settings_save','b7e4f31b4cacb11c220674c809b3d1a5'),
    ('coser_receive','f1163459064c310890a7bfe41238d692'),
    ('coser_review_open_photo','cfec42c29e468b2dee780b0f75f26377'),
    ('coser_wire_staff_roster','587f2e98558880f3811a0e396d5fb887'),
    ('coser_wire_team_once_submit','516cd47b82831bebe0193e8312347382'),
    ('coser_review','e5e89eeb9d35ceae298c5cd807e3ccaa')) as prior(proname,hash)
  where (select count(*) from pg_proc q where q.pronamespace='public'::regnamespace and q.proname=prior.proname and md5(q.prosrc)=prior.hash)<>1
 loop
  raise exception 'Formal routine changed: %',checked;
 end loop;
 if exists(select 1 from public.coser_event_option where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6' and kind='solo') then
   raise exception 'Solo already configured; do not overwrite';
 end if;
end $guard$;

-- Isolated candidate. Does not enable fees, alter existing receipts, or touch historical data.
-- Deployment depends on the authoritative quote, original payment, and intake transaction integrations.

alter table public.coser_event_config
  add column if not exists contest_solo_fee integer check (contest_solo_fee between 0 and 1000000),
  add column if not exists contest_duo_fee integer check (contest_duo_fee between 0 and 1000000);

create or replace function public.coser_pricing_settings_read(p_t text,p_s text)
returns jsonb language sql security definer set search_path='' as $$
 select public.coser_organizer_settings_read(p_t,p_s)
  || case when cfg.contest_solo_fee is not null and cfg.contest_duo_fee is not null
          then jsonb_build_object('competitionFees',jsonb_build_object('solo',cfg.contest_solo_fee,'duo',cfg.contest_duo_fee))
          else '{}'::jsonb end
 from public.coser_event_config cfg
 where cfg.tenant_id=p_t and cfg.session_id=p_s
 and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6'
$$;

create or replace function public.coser_pricing_settings_save(
 p_t text,p_s text,p_revision uuid,p_accepting boolean,p_start timestamptz,p_end timestamptz,p_options jsonb,p_fees jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare res jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
 or jsonb_typeof(p_fees) is distinct from 'object' or p_fees - 'solo' - 'duo' <> '{}'::jsonb
 or jsonb_typeof(p_fees->'solo') is distinct from 'number' or jsonb_typeof(p_fees->'duo') is distinct from 'number'
 or p_fees->>'solo' !~ '^(0|[1-9][0-9]{0,5}|1000000)$'
 or p_fees->>'duo' !~ '^(0|[1-9][0-9]{0,5}|1000000)$' then
   return jsonb_build_object('ok',false,'code','invalid-price');
 end if;
 -- An early client must not be able to activate fees before the release activates the row.
 perform 1 from public.coser_event_config
  where tenant_id=p_t and session_id=p_s and contest_solo_fee is not null and contest_duo_fee is not null for update;
 if not found then return jsonb_build_object('ok',false,'code','pricing-disabled');end if;
 -- Nested existing settings write locks this same row and checks the supplied revision;
 -- any later SQL error aborts the whole operation, including the existing settings write.
 res:=public.coser_organizer_settings_save(p_t,p_s,p_revision,p_accepting,p_start,p_end,p_options);
 if (res->>'ok') is distinct from 'true' then return res;end if;
 update public.coser_event_config
  set contest_solo_fee=(p_fees->>'solo')::integer,contest_duo_fee=(p_fees->>'duo')::integer
  where tenant_id=p_t and session_id=p_s;
 return public.coser_pricing_settings_read(p_t,p_s);
end
$$;
revoke all on function public.coser_pricing_settings_read(text,text) from PUBLIC,anon,authenticated;
revoke all on function public.coser_pricing_settings_save(text,text,uuid,boolean,timestamptz,timestamptz,jsonb,jsonb) from PUBLIC,anon,authenticated;
grant execute on function public.coser_pricing_settings_read(text,text) to service_role;
grant execute on function public.coser_pricing_settings_save(text,text,uuid,boolean,timestamptz,timestamptz,jsonb,jsonb) to service_role;


-- Isolated candidate; apply after pricing-settings.candidate.sql under the authorized review workflow.
-- No fee is enabled and existing records are not repriced by applying this file.

alter table public.coser_entry
 add column if not exists contest_fee_twd integer check(contest_fee_twd between 0 and 1000000),
 add column if not exists contest_fee_revision uuid;
alter table public.coser_event_config add column if not exists contest_pricing_live boolean not null default false;

create or replace function public.coser_pricing_read_public(p_t text,p_s text)
returns jsonb language sql security definer set search_path='' as $$
 select public.coser_wire_public_settings(p_t,p_s)
 || case when c.contest_pricing_live and n.approved and n.public_enabled and n.private_until>clock_timestamp()
    then jsonb_build_object('competitionPricing',jsonb_build_object('active',true,'revision',c.settings_revision,
              'solo',c.contest_solo_fee,'duo',c.contest_duo_fee))
    else '{}'::jsonb end
 from public.coser_event_config c join public.coser_native_settings n using(tenant_id,session_id)
 where c.tenant_id=p_t and c.session_id=p_s and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6'
$$;

-- Keep the pre-migration implementation private; both Worker routes lock
-- native settings -> event config -> staged details. Old worker can still
-- submit existing options when pricing is off, but cannot submit a free
-- contest entry for this event after pricing is switched on.
alter function public.coser_wire_team_once_submit(text,text,text,uuid,text,jsonb)
 rename to coser_team_once_submit_core;
revoke all on function public.coser_team_once_submit_core(text,text,text,uuid,text,jsonb)
 from PUBLIC,anon,authenticated,service_role;

create function public.coser_wire_team_once_submit(t text,s text,m text,req uuid,h text,entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg public.coser_event_config%rowtype; old public.coser_receipt%rowtype;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then
  return jsonb_build_object('ok',false,'code','scope');end if;
 if not exists(select 1 from public.coser_native_settings n where (n.tenant_id,n.session_id)=(t,s)
  and n.approved and n.public_enabled and n.private_until>clock_timestamp() for share) then
  return jsonb_build_object('ok',false,'code','closed');end if;
 select * into cfg from public.coser_event_config c where (c.tenant_id,c.session_id)=(t,s) for update;
 if not found then return jsonb_build_object('ok',false,'code','closed');end if;
 if cfg.contest_pricing_live and entries ?| array['solo','duo'] then
   select * into old from public.coser_receipt r where (r.tenant_id,r.session_id,r.member_id,r.request_id)=(t,s,m,req);
   if found then
     if old.hmac is distinct from h then return jsonb_build_object('ok',false,'code','retry_mismatch');end if;
     return jsonb_build_object('ok',true,'receipt',old.id,'replayed',true);
   end if;
   return jsonb_build_object('ok',false,'code','price-changed');
 end if;
 return public.coser_team_once_submit_core(t,s,m,req,h,entries);
end $$;
revoke all on function public.coser_wire_team_once_submit(text,text,text,uuid,text,jsonb) from PUBLIC,anon,authenticated;
grant execute on function public.coser_wire_team_once_submit(text,text,text,uuid,text,jsonb) to service_role;

create or replace function public.coser_priced_receive(p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg public.coser_event_config%rowtype; result jsonb; rid uuid; old public.coser_receipt%rowtype;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
 or p_m is null or p_req is null or jsonb_typeof(p_entries) is distinct from 'object' then
  return jsonb_build_object('ok',false,'code','invalid');
 end if;
 if not (p_entries ?| array['solo','duo']) then
  return public.coser_wire_team_once_submit(p_t,p_s,p_m,p_req,p_h,p_entries);
 end if;
 -- Lock in the same order as the native service. Settings changes and submission serialize.
 if not exists(select 1 from public.coser_native_settings n where (n.tenant_id,n.session_id)=(p_t,p_s)
  and n.approved and n.public_enabled and n.private_until>clock_timestamp() for share) then
  return jsonb_build_object('ok',false,'code','closed');end if;
 select * into cfg from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 if not found then return jsonb_build_object('ok',false,'code','closed');end if;
 select * into old from public.coser_receipt where (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req);
 if found then
  if old.hmac is distinct from p_h then return jsonb_build_object('ok',false,'code','retry_mismatch');end if;
  -- A response lost after a successful commit returns the original amount even after an admin edit.
  return jsonb_build_object('ok',true,'receipt',old.id,'replayed',true,'contestTotal',
    (select coalesce(sum(e.contest_fee_twd),0) from public.coser_entry e
     where (e.tenant_id,e.session_id,e.receipt_id)=(p_t,p_s,old.id)));
 end if;
 if not cfg.contest_pricing_live then
  if p_price_revision is not null or p_entries?'solo' then return jsonb_build_object('ok',false,'code','closed');end if;
  return public.coser_wire_team_once_submit(p_t,p_s,p_m,p_req,p_h,p_entries);
 end if;
 if p_price_revision is distinct from cfg.settings_revision then
  return jsonb_build_object('ok',false,'code','price-changed');
 end if;
 if cfg.contest_solo_fee is null or cfg.contest_duo_fee is null then
  return jsonb_build_object('ok',false,'code','closed');
 end if;
 -- The existing receipt and all selected entries are created in this same transaction.
 -- Solo is intentionally not accepted by the old receiver until the separate solo schema is ready.
 result:=public.coser_team_once_submit_core(p_t,p_s,p_m,p_req,p_h,p_entries);
 if (result->>'ok') is distinct from 'true' then return result;end if;
 rid:=(result->>'receipt')::uuid;
 update public.coser_entry e
 set contest_fee_twd=case e.kind when 'solo' then cfg.contest_solo_fee else cfg.contest_duo_fee end,
     contest_fee_revision=cfg.settings_revision
 where (e.tenant_id,e.session_id,e.receipt_id)=(p_t,p_s,rid) and e.kind in ('solo','duo')
   and e.contest_fee_revision is null;
 return result||jsonb_build_object('contestTotal',(select coalesce(sum(e.contest_fee_twd),0) from public.coser_entry e
    where (e.tenant_id,e.session_id,e.receipt_id)=(p_t,p_s,rid)));
end
$$;
revoke all on function public.coser_pricing_read_public(text,text),public.coser_priced_receive(text,text,text,uuid,text,jsonb,uuid) from PUBLIC,anon,authenticated;
grant execute on function public.coser_pricing_read_public(text,text),public.coser_priced_receive(text,text,text,uuid,text,jsonb,uuid) to service_role;


-- Run after pricing-receive in isolation only. Force both activation flags off during migration.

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


-- Preserve all original review filters, roles and record IDs. Excludes finance from check-in.

create or replace function public.coser_wire_staff_roster(p_t text,p_s text,p_onsite boolean) returns jsonb
language sql security definer set search_path='' as $f$
 select jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
 'receipt',r.id,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary,
 'stageOrder',e.stage_order,'checkedInAt',e.checked_in_at,'sequence',e.sequence

 ) || case when not p_onsite and e.kind in ('solo','duo') and e.contest_fee_revision is not null
   then jsonb_build_object('contestFeeTwd',e.contest_fee_twd) else '{}'::jsonb end
   || case when not p_onsite and e.kind='photographer' and show.payload ? 'availability' then jsonb_build_object('availability',show.payload->'availability','experience',left(show.payload->>'experience',650)) else '{}'::jsonb end || case when not p_onsite and e.status in ('pending','supplement','accepted') and public.coser_photo_link_valid(coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) then jsonb_build_object('externalPhotoUrl',coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) else '{}'::jsonb end order by r.created_at desc,r.id,e.kind),'[]'::jsonb))
 from public.coser_receipt r join (
 select entry.*, (row_number() over(order by rec.created_at,rec.id,entry.kind))::int as sequence
 from public.coser_entry entry join public.coser_receipt rec
 on (entry.tenant_id,entry.session_id,entry.receipt_id,entry.member_id)=(rec.tenant_id,rec.session_id,rec.id,rec.member_id)
 where entry.tenant_id=p_t and entry.session_id=p_s
) e ON (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and team.discard_at>clock_timestamp()
  and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and show.expires>clock_timestamp()
  and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,r.request_id,e.kind,e.protected_ref)
 where r.tenant_id=p_t and r.session_id=p_s and p_t='tuibile'
 and p_s='SES_46f5567c897d42a181d6' and p_onsite is not null
 and (not p_onsite or (e.status='accepted' and e.kind<>'photographer'));
$f$;


-- Add only a boolean gate and use the existing staff action. No document number,
-- electronic signature copy, payment state, or stage ordering is added here.

alter table public.coser_entry add column solo_door_verified boolean not null default false;
alter table public.coser_entry add constraint coser_solo_door_gate
 check(kind<>'solo' or checked_in_at is null or solo_door_verified);
create function public.coser_clear_solo_door_when_not_accepted() returns trigger
language plpgsql set search_path='' as $f$
begin
 if new.kind='solo' and new.status<>'accepted' then new.solo_door_verified=false;end if;
 return new;
end $f$;
create trigger coser_clear_solo_door_when_not_accepted before update of status on public.coser_entry
 for each row execute function public.coser_clear_solo_door_when_not_accepted();
create function public.coser_solo_checkin(p_t text,p_s text,p_r uuid,p_checked boolean,p_id boolean,p_sign boolean)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare result jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null or p_checked is null
 then return jsonb_build_object('ok',false,'code','scope');end if;
 if p_checked and (p_id is distinct from true or p_sign is distinct from true) then
  return jsonb_build_object('ok',false,'code','solo_door_required');end if;
 perform 1 from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 update public.coser_entry set solo_door_verified=p_checked,
   checked_in_at=case when p_checked then coalesce(checked_in_at,clock_timestamp()) else null end
 where (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,'solo') and status='accepted';
 if not found then return jsonb_build_object('ok',false,'code','missing');end if;
 return jsonb_build_object('ok',true);
end $f$;
revoke all on function public.coser_solo_checkin(text,text,uuid,boolean,boolean,boolean) from PUBLIC,anon,authenticated;
grant execute on function public.coser_solo_checkin(text,text,uuid,boolean,boolean,boolean) to service_role;



create function public.coser_open_solo_door_profile(t text,s text,r uuid,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare profile jsonb;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or a is null or length(a) not between 1 and 160 then return null;end if;
 select jsonb_build_object('memberId',rec.member_id,'ruleVersion',e.rule_version,
   'requestId',rec.request_id,'sealed',show.solo_private_profile) into profile
 from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 join public.coser_wire_staged_show show on (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,'solo',e.protected_ref)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,'solo') and e.status='accepted'
 and show.expires>clock_timestamp() and show.solo_private_profile is not null
 for share of e,show;
 if profile is null then return null;end if;
 insert into public.coser_wire_door_read_audit(tenant_id,session_id,receipt_id,actor) values($1,$2,$3,$4);
 return profile;
end $f$;
revoke all on function public.coser_open_solo_door_profile(text,text,uuid,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_open_solo_door_profile(text,text,uuid,text) to service_role;
create or replace function public.coser_review_open_photo(t text,s text,r uuid,k text,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare target public.coser_native_photo%rowtype; external_url text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or k is null or k not in ('duo','solo','talent','debut','photographer') or a is null or length(a) not between 1 and 160 then return null;end if;
 select coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl') into external_url from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and team.discard_at>clock_timestamp()
  and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and show.expires>clock_timestamp()
  and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,e.protected_ref)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,$4) and e.status in ('pending','supplement','accepted');
 if public.coser_photo_link_valid(external_url) then
  insert into public.coser_photo_review_audit(tenant_id,session_id,receipt_id,kind,actor_id) values($1,$2,$3,$4,$5);
  return jsonb_build_object('externalPhotoUrl',external_url);
 end if;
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


-- Isolated proposal only. Does not create a duplicate registration, payment,
-- pending-review row, stall assignment, or participant communication.
-- Bind only a pre-established canonical native account record. A separate
-- scoped transaction must create that original payment record on acceptance.

alter table public.coser_entry add column contest_native_reg_id text;
create unique index coser_unique_native_charge on public.coser_entry(tenant_id,contest_native_reg_id) where contest_native_reg_id is not null;

create function public.coser_read_native_charge(p_t text,p_s text,p_r uuid,p_k text,p_m text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare x record;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null or p_m is null
 or p_k not in ('solo','duo') then return null;end if;
 select reg.id, e.contest_fee_twd due, reg.paid_amount settled, reg.review_status, reg.payment_status, reg.payment_profile_id
 into x
 from public.coser_entry e join public.registrations reg on (reg.tenant_id,reg.session_id,reg.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,p_r,p_k,p_m)
 and e.status='accepted' and e.contest_fee_twd>0 and e.contest_fee_revision is not null
 and reg.total_amount=e.contest_fee_twd;
 if not found or x.review_status<>'已錄取' or x.settled is null or x.settled<0 or x.settled>x.due or x.payment_profile_id is null
 then return null;end if;
 return jsonb_build_object('id',x.id,'tenant',p_t,'sessionId',p_s,'receiptId',p_r,'kind',p_k,'memberId',p_m,
  'amountTwd',x.due,'settledTwd',x.settled,'paymentProfileId',x.payment_profile_id,
  'revision',concat_ws(':',x.payment_status,x.settled::text,x.payment_profile_id::text),
  'reportStatus',case when x.payment_status in ('待確認','付款待確認','待核對') then 'pending'
   when x.payment_status='未繳費' then 'unreported' else 'unknown' end);
end $f$;
revoke all on function public.coser_read_native_charge(text,text,uuid,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_read_native_charge(text,text,uuid,text,text) to service_role;


-- Proposed original 2BL bank-transfer integration. Run only in isolated verification.
-- Every write is to the original registrations/payments tables; Coser entry holds
-- only its immutable native reference. All non-Coser finance remains unchanged.

alter table public.coser_entry add column contest_transfer_request uuid;

create function public.coser_prepare_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_m text,p_profile_id text,p_profile_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; mem public.members%rowtype; profile public.payment_profiles%rowtype;
 current_profile text; s_event text; native_id text; existing public.registrations%rowtype;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null
 or p_k not in ('solo','duo') or p_m is null or trim(p_m)='' or p_profile_id is null or p_profile_id=''
 or jsonb_typeof(p_profile_snapshot) is distinct from 'object' or p_profile_snapshot->>'payment_profile_id' is distinct from p_profile_id
 or (p_profile_snapshot->'allowed_methods'->>'bank') is distinct from 'true'
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry
 where (tenant_id,session_id,receipt_id,kind,member_id)=(p_t,p_s,p_r,p_k,p_m) for update;
 if not found or e.status<>'accepted' or e.contest_fee_twd is null or e.contest_fee_twd<=0 or e.contest_fee_revision is null
 then return jsonb_build_object('ok',false,'code','not-payable');end if;
 if e.contest_native_reg_id is not null then
  select * into existing from public.registrations
   where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for share;
  if not found or existing.total_amount is distinct from e.contest_fee_twd or existing.review_status<>'已錄取'
  then return jsonb_build_object('ok',false,'code','native-record-unverified');end if;
  return jsonb_build_object('ok',true,'id',existing.id,'replayed',true);
 end if;
 select payment_profile_id,event_id into current_profile,s_event from public.sessions
  where (tenant_id,id)=(p_t,p_s) for share;
 if not found or (nullif(current_profile,'') is not null and current_profile<>p_profile_id)
  then return jsonb_build_object('ok',false,'code','profile-changed');end if;
 select * into profile from public.payment_profiles where tenant_id=p_t and id=p_profile_id
  and is_enabled and (nullif(current_profile,'') is not null or is_default) for share;
 if not found or coalesce((profile.allowed_methods::jsonb->>'bank')::boolean,false) is not true
 then return jsonb_build_object('ok',false,'code','profile-unavailable');end if;
 select * into mem from public.members where tenant_id=p_t and member_id=p_m for share;
 if not found or nullif(trim(mem.email),'') is null or nullif(trim(mem.phone),'') is null
  then return jsonb_build_object('ok',false,'code','member-record-unverified');end if;
 native_id:='REG-COSER-'||replace(p_r::text,'-','')||'-'||p_k;
 insert into public.registrations(id,tenant_id,session_id,event_id,email,phone,member_id,name,brand_name,
    amount,total_amount,paid_amount,deposit,stall_count,review_status,payment_status,payment_profile_id,
    payment_profile_snapshot,seat_choice_intent,seat_choice_status,created_at)
 values(native_id,p_t,p_s,s_event,mem.email,mem.phone,mem.email,coalesce(nullif(trim(mem.name),''),e.safe_summary),
    case when p_k='solo' then '幻日祭全國賽｜單人組' else '幻日祭全國賽｜雙人組' end,
    e.contest_fee_twd,e.contest_fee_twd,0,0,0,'已錄取','未繳費',p_profile_id,
    p_profile_snapshot,'auto','pending',clock_timestamp());
 update public.coser_entry x set contest_native_reg_id=native_id
 where (x.tenant_id,x.session_id,x.receipt_id,x.kind)=(p_t,p_s,p_r,p_k);
 return jsonb_build_object('ok',true,'id',native_id);
end $f$;

create function public.coser_report_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_m text,p_req uuid,p_last5 text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; native_pay_id text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null
 or p_k not in ('solo','duo') or p_m is null or p_req is null or p_last5 is null or p_last5 !~ '^[0-9]{5}$'
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry where (tenant_id,session_id,receipt_id,kind,member_id)=(p_t,p_s,p_r,p_k,p_m) for update;
 if not found or e.status<>'accepted' or e.contest_native_reg_id is null or e.contest_fee_twd<=0
 then return jsonb_build_object('ok',false,'code','not-payable');end if;
 select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for update;
 if not found or reg.review_status<>'已錄取' or reg.total_amount is distinct from e.contest_fee_twd
  or reg.paid_amount is distinct from 0
 then return jsonb_build_object('ok',false,'code','native-record-unverified');end if;
 native_pay_id:='PAY-COSER-'||replace(p_r::text,'-','')||'-'||p_k;
 if e.contest_transfer_request is not null then
   if e.contest_transfer_request=p_req and exists(select 1 from public.payments p
    where (p.tenant_id,p.session_id,p.id,p.registration_id,p.trade_no,p.status)=(p_t,p_s,native_pay_id,reg.id,p_last5,'待確認'))
   then return jsonb_build_object('ok',true,'status','reported','replayed',true);end if;
   return jsonb_build_object('ok',false,'code','already-reported');
 end if;
 if reg.payment_status<>'未繳費' or (reg.payment_profile_snapshot::jsonb->'allowed_methods'->>'bank') is distinct from 'true'
 then return jsonb_build_object('ok',false,'code','method-unavailable');end if;
 insert into public.payments(id,tenant_id,session_id,reg_id,registration_id,email,amount,method,trade_no,status,
    payment_profile_id,payment_profile_snapshot,created_at)
 values(native_pay_id,p_t,p_s,reg.id,reg.id,reg.email,e.contest_fee_twd,'匯款',p_last5,'待確認',
    reg.payment_profile_id,reg.payment_profile_snapshot,clock_timestamp());
 update public.registrations x set payment_status='付款待確認',payment_method='匯款',payment_last5=p_last5
 where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,reg.id);
 update public.coser_entry x set contest_transfer_request=p_req where (x.tenant_id,x.session_id,x.receipt_id,x.kind)=(p_t,p_s,p_r,p_k);
 return jsonb_build_object('ok',true,'status','reported');
end $f$;

create function public.coser_confirm_native_transfer(p_t text,p_s text,p_reg text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; pay public.payments%rowtype; stamp timestamptz;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_reg is null
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry where (tenant_id,session_id,contest_native_reg_id)=(p_t,p_s,p_reg) for update;
 if not found or e.status<>'accepted' or e.contest_transfer_request is null
 then return jsonb_build_object('ok',false,'code','not-reported');end if;
 select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,p_reg) for update;
 select * into pay from public.payments where (tenant_id,session_id,registration_id,id)=(
  p_t,p_s,p_reg,'PAY-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind) for update;
 if not found or reg.id is null or pay.amount is distinct from e.contest_fee_twd or reg.total_amount is distinct from e.contest_fee_twd
  or reg.review_status is distinct from '已錄取' or pay.payment_profile_id is distinct from reg.payment_profile_id
 then return jsonb_build_object('ok',false,'code','unverified');end if;
 if reg.payment_status='已繳費' and pay.status='已確認' and reg.paid_amount=e.contest_fee_twd
 then return jsonb_build_object('ok',true,'replayed',true);end if;
 if reg.payment_status<>'付款待確認' or pay.status<>'待確認' or reg.paid_amount is distinct from 0 then
  return jsonb_build_object('ok',false,'code','state-changed');end if;
 stamp:=clock_timestamp();
 update public.payments x set status='已確認',paid_at=stamp where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,pay.id);
 update public.registrations x set payment_status='已繳費',paid_amount=e.contest_fee_twd,paid_at=stamp
 where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,p_reg);
 return jsonb_build_object('ok',true);
end $f$;

revoke all on function public.coser_prepare_native_transfer(text,text,uuid,text,text,text,jsonb),
 public.coser_report_native_transfer(text,text,uuid,text,text,uuid,text),
 public.coser_confirm_native_transfer(text,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_prepare_native_transfer(text,text,uuid,text,text,text,jsonb),
 public.coser_report_native_transfer(text,text,uuid,text,text,uuid,text),
 public.coser_confirm_native_transfer(text,text,text) to service_role;


-- Candidate only: original review decision and native receivable in one transaction.
-- Called only after the original staff permission checks, also preserving legacy free.

create function public.coser_review_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_expected text,p_next text,
 p_actor text,p_note text,p_profile_id text,p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; res jsonb; native jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_k not in('solo','duo')
 then return jsonb_build_object('ok',false,'code','scope');end if;
 perform 1 from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 select * into e from public.coser_entry where (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,p_k) for update;
 if not found then return jsonb_build_object('ok',false,'code','missing');end if;
 if p_next<>'accepted' and e.contest_native_reg_id is not null then
  select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for update;
  -- Once reported or paid, do not silently undo a financial event through Review.
  if not found or reg.payment_status not in ('未繳費','免收') or coalesce(reg.paid_amount,0)>0 or e.contest_transfer_request is not null
  then return jsonb_build_object('ok',false,'code','finance-review-required');end if;
 end if;
 res:=public.coser_review(p_t,p_s,p_r,p_k,p_expected,p_next,p_actor,p_note);
 if res->>'ok' is distinct from 'true' then return res;end if;
 if p_next='accepted' and e.contest_fee_twd>0 then
  if e.contest_native_reg_id is not null then
   update public.registrations x set review_status='已錄取',payment_status='未繳費'
   where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,e.contest_native_reg_id) and x.payment_status='免收' and x.paid_amount=0;
  end if;
  native:=public.coser_prepare_native_transfer(p_t,p_s,p_r,p_k,e.member_id,p_profile_id,p_snapshot);
  if native->>'ok' is distinct from 'true' then raise exception using errcode='P2B14';end if;
 elsif p_next<>'accepted' and e.contest_native_reg_id is not null then
  update public.registrations x set review_status='已取消',payment_status='免收'
  where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,e.contest_native_reg_id);
 end if;
 return res;
exception when sqlstate 'P2B14' then
 return jsonb_build_object('ok',false,'code','finance-not-ready');
end $f$;

create function public.coser_read_owned_contest_fee(p_t text,p_s text,p_r uuid,p_k text,p_m text)
returns jsonb language sql security definer set search_path='' as $f$
 select jsonb_build_object('tenant',e.tenant_id,'sessionId',e.session_id,'receiptId',e.receipt_id,
  'kind',e.kind,'memberId',e.member_id,'status',e.status,'feeTwd',e.contest_fee_twd,'priceRevision',e.contest_fee_revision)
 from public.coser_entry e where
 (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,p_r,p_k,p_m)
 and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6' and p_k in ('solo','duo')
$f$;
revoke all on function public.coser_review_native_transfer(text,text,uuid,text,text,text,text,text,text,jsonb),
 public.coser_read_owned_contest_fee(text,text,uuid,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_review_native_transfer(text,text,uuid,text,text,text,text,text,text,jsonb),
 public.coser_read_owned_contest_fee(text,text,uuid,text,text) to service_role;


do $end$
begin
 if not exists(select 1 from public.coser_event_config where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6'
   and not contest_pricing_live and contest_solo_fee is null and contest_duo_fee is null)
 or not exists(select 1 from public.coser_event_option where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6' and kind='solo' and not accepting)
 then raise exception 'Migration must not enable intake or fees';end if;
end $end$;
select '2BL contest schema preflight passed without commits' as result;
rollback;
