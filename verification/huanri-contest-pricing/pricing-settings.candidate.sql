-- Isolated candidate. Does not enable fees, alter existing receipts, or touch historical data.
-- Deployment depends on the authoritative quote, original payment, and intake transaction integrations.
begin;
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
commit;
