-- Isolated candidate; apply after pricing-settings.candidate.sql under the authorized review workflow.
-- No fee is enabled and existing records are not repriced by applying this file.
begin;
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
commit;
