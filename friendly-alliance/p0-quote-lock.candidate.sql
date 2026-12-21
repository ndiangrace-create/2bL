-- INDEPENDENT CANDIDATE ONLY. Never install in the production migration set.
-- The reviewed server reads full rows for pricing; recheck those same snapshots
-- under the existing transaction locks. Counter and timestamp churn from other
-- registrations is deliberately excluded; the inner RPC rechecks capacity.
-- Full-row comparisons are conservative (even unrelated config edits can reject).
-- These wrappers do NOT verify member/tenant setting changes or authorize
-- payment/financial finalization.
-- Canonical enabled registration windows are rechecked after taking all row locks.
-- Unparseable enabled schedules fail closed in this independent candidate.
create function public.p0_registration_window_open_candidate(raw jsonb, at_time timestamptz)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public
as $window$
declare w jsonb; start_at timestamptz; end_at timestamptz; active boolean:=false;
begin
  if raw is null or raw='null'::jsonb then return true; end if;
  if jsonb_typeof(raw)='string' then raw:=(raw#>>'{}')::jsonb; end if;
  if jsonb_typeof(raw) is distinct from 'object' then return false; end if;
  if coalesce(raw->>'enabled','false')<>'true' then return true; end if;
  if jsonb_typeof(raw->'windows') is distinct from 'array' then return false; end if;
  if jsonb_array_length(raw->'windows')=0 then return false; end if;
  for w in select value from jsonb_array_elements(raw->'windows') loop
    -- The current main canonicalRegistrationSchedule writes UTC ISO milliseconds.
    -- Do not let PostgreSQL accept ambiguous local dates, infinity, or relative dates.
    if coalesce(w->>'openAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      or coalesce(w->>'closeAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' then return false; end if;
    start_at:=(w->>'openAt')::timestamptz;
    end_at:=(w->>'closeAt')::timestamptz;
    if start_at>end_at then return false; end if;
    if at_time>=start_at and at_time<=end_at then active:=true; end if;
  end loop;
  return active;
exception when others then return false;
end
$window$;
revoke all on function public.p0_registration_window_open_candidate(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.p0_registration_window_open_candidate(jsonb,timestamptz) to service_role;

create function public.create_registration_quote_guard_candidate(
  p_tenant_id text, p_row jsonb, p_session_snapshot jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $guard$
declare s public.sessions%rowtype;
begin
  if jsonb_typeof(p_session_snapshot) is distinct from 'object' or
     jsonb_typeof(p_row) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','quote-snapshot-invalid');
  end if;
  select * into s from public.sessions where tenant_id=p_tenant_id and id=p_row->>'session_id' for update;
  if not found or (to_jsonb(s)-array['current_count','updated_at']) is distinct from
      (p_session_snapshot-array['current_count','updated_at']) then
    return jsonb_build_object('ok',false,'code','quote-config-changed');
  end if;
  if not public.p0_registration_window_open_candidate(to_jsonb(s)->'registration_schedule_json',date_trunc('milliseconds',clock_timestamp())) then
    return jsonb_build_object('ok',false,'code','registration-window-closed');
  end if;
  return public.create_registration_atomic_v2_candidate(p_tenant_id,p_row);
exception when others then
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$guard$;

create function public.create_bundle_quote_guard_candidate(
  p_tenant_id text, p_bundle_group_id text, p_rows jsonb, p_merges jsonb,
  p_session_snapshots jsonb, p_bundle_snapshot jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $guard$
declare s public.sessions%rowtype; b public.session_bundles%rowtype; r jsonb; ids text[]; checked_at timestamptz;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or
     jsonb_typeof(p_session_snapshots) is distinct from 'object' or
     jsonb_typeof(p_bundle_snapshot) is distinct from 'object' or
     nullif(btrim(p_tenant_id),'') is null or nullif(btrim(p_bundle_group_id),'') is null then
    return jsonb_build_object('ok',false,'code','quote-snapshot-invalid');
  end if;
  if jsonb_array_length(p_rows)<>2 or p_merges is distinct from '[]'::jsonb then
    return jsonb_build_object('ok',false,'code','quote-snapshot-invalid');
  end if;
  select array_agg(x->>'session_id' order by x->>'session_id') into ids from jsonb_array_elements(p_rows) x;
  if ids[1] is null or ids[2] is null or ids[1]=ids[2] then
    return jsonb_build_object('ok',false,'code','quote-snapshot-invalid');
  end if;
  -- Match the inner RPC's lock order: group -> bundle -> sorted sessions.
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array('2bl-bundle-group-v2',p_tenant_id,p_bundle_group_id)::text,0));
  select * into b from public.session_bundles where tenant_id=p_tenant_id and id=p_rows->0->>'bundle_id' for update;
  if not found or to_jsonb(b) is distinct from p_bundle_snapshot then
    return jsonb_build_object('ok',false,'code','quote-config-changed');
  end if;
  perform 1 from public.sessions where tenant_id=p_tenant_id and id=any(ids) order by id for update;
  for r in select value from jsonb_array_elements(p_rows) loop
    select * into s from public.sessions where tenant_id=p_tenant_id and id=r->>'session_id';
    if not found or (to_jsonb(s)-array['current_count','updated_at']) is distinct from
      ((p_session_snapshots->(r->>'session_id'))-array['current_count','updated_at']) then
      return jsonb_build_object('ok',false,'code','quote-config-changed');
    end if;
  end loop;
  -- Both sessions use one actual clock sample after all snapshots and locks,
  -- rather than the transaction start time (which can precede a lock wait).
  checked_at:=date_trunc('milliseconds',clock_timestamp());
  for s in select * from public.sessions where tenant_id=p_tenant_id and id=any(ids) loop
    if not public.p0_registration_window_open_candidate(to_jsonb(s)->'registration_schedule_json',checked_at) then
      return jsonb_build_object('ok',false,'code','registration-window-closed');
    end if;
  end loop;
  return public.create_bundle_registrations_atomic_v2_candidate(p_tenant_id,p_bundle_group_id,p_rows,p_merges);
exception when others then
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$guard$;
revoke all on function public.create_registration_quote_guard_candidate(text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.create_bundle_quote_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_registration_quote_guard_candidate(text,jsonb,jsonb) to service_role;
grant execute on function public.create_bundle_quote_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb) to service_role;
