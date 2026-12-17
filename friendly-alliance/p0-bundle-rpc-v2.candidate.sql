-- ISOLATED CANDIDATE ONLY. Not a migration or production deployment.
-- Catalog reviewed 2026-12-17: connected active project has no registrations.member_id.
-- The observed four-argument RPC ignored p_merges and only accepts two new rows.
-- This separate version safely supports two ALL-NEW rows; never mutates historical rows.
-- Do not switch Worker traffic until deployment mapping, full pricing/day-capacity,
-- cross-path concurrency, financial detail and merge acceptance are verified.
create function public.create_bundle_registrations_atomic_v2_candidate(
  p_tenant_id text, p_bundle_group_id text, p_rows jsonb, p_merges jsonb
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public
as $candidate$
declare
  r jsonb;
  v_reg public.registrations%rowtype;
  s public.sessions%rowtype;
  v_bundle public.session_bundles%rowtype;
  v_bundle_id text;
  v_email text;
  v_phone text;
  v_expected text[];
  v_actual text[];
  v_ids text[];
  v_qty integer;
  v_limit integer;
  v_day jsonb;
  v_selected jsonb;
  v_day_limit bigint;
  v_day_used bigint;
begin
  if nullif(btrim(p_tenant_id),'') is null or nullif(btrim(p_bundle_group_id),'') is null then
    return jsonb_build_object('ok',false,'code','identity-required');
  end if;
  if p_tenant_id <> btrim(p_tenant_id) or p_bundle_group_id <> btrim(p_bundle_group_id) then
    return jsonb_build_object('ok',false,'code','identity-required');
  end if;
  if p_merges is distinct from '[]'::jsonb then
    return jsonb_build_object('ok',false,'code','merge-review-required');
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    return jsonb_build_object('ok',false,'code','rows-required');
  end if;
  if jsonb_array_length(p_rows) <> 2 then
    return jsonb_build_object('ok',false,'code','two-new-rows-required');
  end if;
  v_bundle_id := nullif(btrim(p_rows->0->>'bundle_id'),'');
  v_email := nullif(lower(btrim(p_rows->0->>'email')),'');
  v_phone := nullif(btrim(p_rows->0->>'phone'),'');
  if v_bundle_id is null or v_email is null or v_phone is null then
    return jsonb_build_object('ok',false,'code','identity-required');
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) is distinct from 'object'
       or r->>'tenant_id' is distinct from p_tenant_id
       or r->>'bundle_group_id' is distinct from p_bundle_group_id
       or r->>'bundle_id' is distinct from v_bundle_id
       or lower(btrim(r->>'email')) is distinct from v_email
       or btrim(r->>'phone') is distinct from v_phone
       or nullif(btrim(r->>'id'),'') is null
       or nullif(btrim(r->>'session_id'),'') is null
       or coalesce(r->>'stall_count','') !~ '^[1-9][0-9]*$'
       or (r ? 'member_id' and lower(btrim(r->>'member_id')) is distinct from v_email)
       or (r->>'paid_amount')::numeric is distinct from 0::numeric
    then return jsonb_build_object('ok',false,'code','row-identity-invalid'); end if;
  end loop;
  select array_agg(x->>'session_id' order by x->>'session_id'),array_agg(x->>'id' order by x->>'id')
    into v_actual,v_ids from jsonb_array_elements(p_rows) x;
  if v_actual[1]=v_actual[2] or v_ids[1]=v_ids[2] then
    return jsonb_build_object('ok',false,'code','duplicate-input');
  end if;
  -- Payment and refund lookups use the tenant + group ID, not the bundle ID.
  -- Serialize this key even when the incoming rows refer to disjoint bundles.
  -- Never reuse a historical group, including canceled or refunded rows.
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array('2bl-bundle-group-v2',p_tenant_id,p_bundle_group_id)::text,0));
  if exists(select 1 from public.registrations q where q.tenant_id=p_tenant_id
      and btrim(q.bundle_group_id)=p_bundle_group_id) then
    return jsonb_build_object('ok',false,'code','bundle-group-already-used');
  end if;
  select * into strict v_bundle from public.session_bundles
    where tenant_id=p_tenant_id and id=v_bundle_id for update;
  if v_bundle.active is distinct from true then
    return jsonb_build_object('ok',false,'code','bundle-inactive');
  end if;
  select array_agg(btrim(x) order by btrim(x)) into v_expected
    from unnest(string_to_array(v_bundle.session_ids,',')) x;
  if v_expected is distinct from v_actual then
    return jsonb_build_object('ok',false,'code','bundle-session-changed');
  end if;
  -- Always acquire locks in the same order before re-reading capacity and status.
  perform 1 from public.sessions where tenant_id=p_tenant_id and id=any(v_actual)
    order by id for update;
  for r in select value from jsonb_array_elements(p_rows) loop
    select * into strict s from public.sessions where tenant_id=p_tenant_id and id=r->>'session_id';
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
  end loop;
  -- Defaults are intentional: the reviewed Worker does not supply the NOT NULL
  -- payment_terms_snapshot. Do not read a nonexistent member_id field.
  for r in select value from jsonb_array_elements(p_rows) loop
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
      v_reg.bundle_id,
      v_reg.bundle_group_id,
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
      v_reg.checkin_status,
      v_reg.clear_status,
      v_reg.deposit_refunded,
      v_reg.stall_number,
      v_reg.seat_choice_intent,
      v_reg.seat_choice_status,
      v_reg.selected_dates_json,
      v_reg.addon_qty_json,
      v_reg.tax_id,
      v_reg.invoice_title,
      v_reg.invoice_type,
      v_reg.invoice_email,
      v_reg.invoice_carrier,
      v_reg.invoice_status,
      v_reg.reminder_sent,
      v_reg.created_at,
      v_reg.agreement_accepted,
      v_reg.agreement_viewed
    );
  end loop;
  return jsonb_build_object('ok',true,'created',2,'bundleGroupId',p_bundle_group_id,'ids',to_jsonb(v_ids));
exception when others then
  -- The exception block rolls back its writes; never leak private DB error details.
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$candidate$;
revoke all on function public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb) to service_role;
)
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
  end loop;
  -- Defaults are intentional: the reviewed Worker does not supply the NOT NULL
  -- payment_terms_snapshot. Do not read a nonexistent member_id field.
  for r in select value from jsonb_array_elements(p_rows) loop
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
      v_reg.bundle_id,
      v_reg.bundle_group_id,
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
      v_reg.checkin_status,
      v_reg.clear_status,
      v_reg.deposit_refunded,
      v_reg.stall_number,
      v_reg.seat_choice_intent,
      v_reg.seat_choice_status,
      v_reg.selected_dates_json,
      v_reg.addon_qty_json,
      v_reg.tax_id,
      v_reg.invoice_title,
      v_reg.invoice_type,
      v_reg.invoice_email,
      v_reg.invoice_carrier,
      v_reg.invoice_status,
      v_reg.reminder_sent,
      v_reg.created_at,
      v_reg.agreement_accepted,
      v_reg.agreement_viewed
    );
  end loop;
  return jsonb_build_object('ok',true,'created',2,'bundleGroupId',p_bundle_group_id,'ids',to_jsonb(v_ids));
exception when others then
  -- The exception block rolls back its writes; never leak private DB error details.
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$candidate$;
revoke all on function public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb) to service_role;
