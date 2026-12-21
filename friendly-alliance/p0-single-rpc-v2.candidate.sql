-- INDEPENDENT P0 CANDIDATE ONLY; NOT a migration or a release.
-- Single public NEW registration, same session-row lock as the two-leg candidate.
-- Existing manual paid/historical workflows and all finance side effects remain separate.
-- Do not route traffic until all competing paths and pricing/financial writes are verified.
create function public.create_registration_atomic_v2_candidate(
  p_tenant_id text, p_row jsonb
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public
as $candidate$
declare
  r jsonb;
  v_reg public.registrations%rowtype;
  s public.sessions%rowtype;
  v_email text;
  v_phone text;
  v_qty integer;
  v_limit integer;
  v_day jsonb;
  v_selected jsonb;
  v_day_limit bigint;
  v_day_used bigint;
  v_event_id text;
begin
  if nullif(btrim(p_tenant_id),'') is null or p_tenant_id <> btrim(p_tenant_id)
    or jsonb_typeof(p_row) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','identity-required');
  end if;
  r:=p_row;
  v_email:=nullif(lower(btrim(r->>'email')),'');
  v_phone:=nullif(btrim(r->>'phone'),'');
  if v_email is null or v_phone is null then
    return jsonb_build_object('ok',false,'code','identity-required');
  end if;
    if jsonb_typeof(r) is distinct from 'object'
       or r->>'tenant_id' is distinct from p_tenant_id
       or coalesce(r->>'bundle_group_id','') <> ''
       or coalesce(r->>'bundle_id','') <> ''
       or lower(btrim(r->>'email')) is distinct from v_email
       or btrim(r->>'phone') is distinct from v_phone
       or nullif(btrim(r->>'id'),'') is null
       or nullif(btrim(r->>'session_id'),'') is null
       or coalesce(r->>'stall_count','') !~ '^[1-9][0-9]*$'
       or (r ? 'member_id' and lower(btrim(r->>'member_id')) is distinct from v_email)
       or (r->>'paid_amount')::numeric is distinct from 0::numeric
    then return jsonb_build_object('ok',false,'code','row-identity-invalid'); end if;
    -- Defense in depth at the new-row transaction boundary. The reviewed Worker
    -- emits numeric amounts, equal amount/total_amount and only new-row statuses.
    -- This validates consistency, not authoritative pricing or financial ledger writes.
    if exists(select 1 from unnest(array['amount','total_amount','deposit','addon_amount','paid_amount']) as k(field)
      where jsonb_typeof(r->k.field) is distinct from 'number') then
      return jsonb_build_object('ok',false,'code','new-row-finance-invalid');
    end if;
    if (r->>'amount')::numeric < 0
       or (r->>'amount')::numeric is distinct from (r->>'total_amount')::numeric
       or (r->>'deposit')::numeric < 0 or (r->>'addon_amount')::numeric < 0
       or (r->>'deposit')::numeric+(r->>'addon_amount')::numeric > (r->>'total_amount')::numeric
       or r->>'payment_status' is distinct from
         (case when (r->>'total_amount')::numeric=0 then '免費' else '未繳費' end)
       or coalesce(r->>'review_status','') not in ('待審核','已錄取')
    then return jsonb_build_object('ok',false,'code','new-row-finance-invalid'); end if;
    -- Canonical initial states match the reviewed public registration Worker.
    -- Missing optional fields use defaults; explicit contradictory fields fail.
    if exists(select 1 from (values
      ('checkin_status','未報到'),('clear_status','未清場'),
      ('deposit_refunded','未退押金'),('stall_number',''),('seat_choice_status','pending')
    ) as initial(field,expected) where r ? initial.field
      and (r->>initial.field) is distinct from initial.expected)
      or (r ? 'seat_choice_intent' and coalesce(r->>'seat_choice_intent','') not in ('auto','paid'))
      or (r ? 'invoice_status' and (r->>'invoice_status' is null or r->>'invoice_status' not in ('','待開立')))
      or (r ? 'reminder_sent' and r->'reminder_sent' is distinct from 'false'::jsonb)
    then return jsonb_build_object('ok',false,'code','new-row-lifecycle-invalid'); end if;
  -- Acquire the same row lock as create_bundle_registrations_atomic_v2_candidate.
  -- Do not call claim_session_slot first: the count and insert share this transaction.
  perform 1 from public.sessions where tenant_id=p_tenant_id and id=r->>'session_id' for update;
    select * into strict s from public.sessions where tenant_id=p_tenant_id and id=r->>'session_id';
    -- Match main cleanEventId and recheck the event binding under the lock.
    v_event_id:=nullif(btrim(s.event_id),'');
    if lower(v_event_id) in ('0','null','undefined') then v_event_id:=null; end if;
    if r->>'event_id' is distinct from v_event_id then
      return jsonb_build_object('ok',false,'code','event-binding-changed');
    end if;
    if coalesce(s.force_cancel,false) or btrim(coalesce(s.status,'')) in
      ('關閉','已關閉','停用','封存','已封存','取消','已取消','已截止') then
      return jsonb_build_object('ok',false,'code','session-closed');
    end if;
    v_qty:=(r->>'stall_count')::integer;
    v_limit:=case when coalesce(s.max_stalls,0)>0 then s.max_stalls else coalesce(s.limit_count,0) end;
    if v_limit>0 and coalesce(s.current_count,0)::bigint+v_qty>v_limit then
      return jsonb_build_object('ok',false,'code','capacity-exceeded');
    end if;
    -- Check day limits under the session lock. Empty legacy dates occupy all
    -- configured days; malformed historic selections conservatively occupy all.
    v_selected:=r->'selected_dates_json';
    if jsonb_typeof(v_selected) is distinct from 'array'
       or jsonb_typeof(s.dates_json) is distinct from 'array' then
      return jsonb_build_object('ok',false,'code','day-config-invalid');
    end if;
    if exists(select 1 from jsonb_array_elements(s.dates_json) d
      where jsonb_typeof(d) is distinct from 'object'
         or nullif(btrim(d->>'date'),'') is null
         or coalesce(d->>'limit','0') !~ '^[0-9]+$')
       or (select count(*) from jsonb_array_elements(s.dates_json)) <>
          (select count(distinct d->>'date') from jsonb_array_elements(s.dates_json) d) then
      return jsonb_build_object('ok',false,'code','day-config-invalid');
    end if;
    if exists(select 1 from jsonb_array_elements(v_selected) x
      where jsonb_typeof(x) is distinct from 'string'
         or not exists(select 1 from jsonb_array_elements(s.dates_json) d where d->>'date'=(x#>>'{}')))
       or (select count(*) from jsonb_array_elements(v_selected)) <>
          (select count(distinct x) from jsonb_array_elements(v_selected) x) then
      return jsonb_build_object('ok',false,'code','day-selection-invalid');
    end if;
    for v_day in select value from jsonb_array_elements(s.dates_json) loop
      if jsonb_array_length(v_selected)>0 and not (v_selected ? (v_day->>'date')) then continue; end if;
      v_day_limit:=coalesce(v_day->>'limit','0')::bigint;
      if v_day_limit=0 then continue; end if;
      select coalesce(sum(greatest(coalesce(q.stall_count,1),1)::bigint),0) into v_day_used
        from public.registrations q where q.tenant_id=p_tenant_id and q.session_id=s.id
        and btrim(coalesce(q.review_status,'')) not in ('已取消','不錄取','未錄取')
        and btrim(coalesce(q.transfer_status,'')) not in ('已退費','已退款','refunded')
        and (case when jsonb_typeof(q.selected_dates_json)='array'
           then jsonb_array_length(q.selected_dates_json)=0 or q.selected_dates_json ? (v_day->>'date')
             or exists(select 1 from jsonb_array_elements(q.selected_dates_json) x
                where jsonb_typeof(x) is distinct from 'string'
                   or not exists(select 1 from jsonb_array_elements(s.dates_json) d where d->>'date'=(x#>>'{}')))
           else true end);
      if v_day_used+v_qty>v_day_limit then
        return jsonb_build_object('ok',false,'code','day-capacity-exceeded');
      end if;
    end loop;
    if exists(select 1 from public.registrations q where q.tenant_id=p_tenant_id
       and q.session_id=s.id and lower(btrim(q.email))=v_email
       and btrim(coalesce(q.review_status,'')) not in ('已取消','不錄取')
       and btrim(coalesce(q.transfer_status,'')) not in ('已退費','已退款')) then
      return jsonb_build_object('ok',false,'code','duplicate-registration');
    end if;
  -- Explicit columns/defaults mirror the independently reviewed new-bundle insert.
    v_reg:=jsonb_populate_record(null::public.registrations,r);
    update public.sessions set current_count=coalesce(current_count,0)+v_reg.stall_count,
      updated_at=now() where tenant_id=p_tenant_id and id=v_reg.session_id;
    insert into public.registrations (
      id,
      tenant_id,
      bundle_id,
      bundle_group_id,
      session_id,
      event_id,
      email,
      name,
      phone,
      brand_name,
      brand_intro,
      sell_category,
      sell_items,
      sell_link,
      photo_url,
      fb_url,
      ig_url,
      equipment_json,
      custom_fields_json,
      participants_json,
      stall_count,
      deposit,
      review_status,
      payment_status,
      amount,
      total_amount,
      addon_amount,
      paid_amount,
      checkin_status,
      clear_status,
      deposit_refunded,
      stall_number,
      seat_choice_intent,
      seat_choice_status,
      selected_dates_json,
      addon_qty_json,
      tax_id,
      invoice_title,
      invoice_type,
      invoice_email,
      invoice_carrier,
      invoice_status,
      reminder_sent,
      created_at,
      agreement_accepted,
      agreement_viewed
    ) values (
      v_reg.id,
      v_reg.tenant_id,
      '',
      '',
      v_reg.session_id,
      v_reg.event_id,
      v_reg.email,
      v_reg.name,
      v_reg.phone,
      v_reg.brand_name,
      v_reg.brand_intro,
      v_reg.sell_category,
      v_reg.sell_items,
      v_reg.sell_link,
      v_reg.photo_url,
      v_reg.fb_url,
      v_reg.ig_url,
      v_reg.equipment_json,
      v_reg.custom_fields_json,
      v_reg.participants_json,
      v_reg.stall_count,
      v_reg.deposit,
      v_reg.review_status,
      v_reg.payment_status,
      v_reg.amount,
      v_reg.total_amount,
      v_reg.addon_amount,
      v_reg.paid_amount,
      '未報到',
      '未清場',
      '未退押金',
      '',
      coalesce(v_reg.seat_choice_intent,'auto'),
      'pending',
      v_reg.selected_dates_json,
      v_reg.addon_qty_json,
      v_reg.tax_id,
      v_reg.invoice_title,
      v_reg.invoice_type,
      v_reg.invoice_email,
      v_reg.invoice_carrier,
      coalesce(v_reg.invoice_status,''),
      false,
      v_reg.created_at,
      v_reg.agreement_accepted,
      v_reg.agreement_viewed
    );
  return jsonb_build_object('ok',true,'created',1,'id',v_reg.id);
exception when others then
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$candidate$;
revoke all on function public.create_registration_atomic_v2_candidate(text,jsonb) from public,anon,authenticated;
grant execute on function public.create_registration_atomic_v2_candidate(text,jsonb) to service_role;
