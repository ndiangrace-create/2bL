-- INDEPENDENT CANDIDATE ONLY. Never install in the production migration set.
-- The reviewed server reads full rows for pricing; recheck those same snapshots
-- under the existing transaction locks. Counter and timestamp churn from other
-- registrations is deliberately excluded; the inner RPC rechecks capacity.
-- Full-row comparisons are conservative (even unrelated config edits can reject).
-- These wrappers do NOT verify member/tenant setting changes or wall-clock
-- schedule transitions, and do NOT authorize payment/financial finalization.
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
declare s public.sessions%rowtype; b public.session_bundles%rowtype; r jsonb; ids text[];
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
  return public.create_bundle_registrations_atomic_v2_candidate(p_tenant_id,p_bundle_group_id,p_rows,p_merges);
exception when others then
  return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$guard$;
revoke all on function public.create_registration_quote_guard_candidate(text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.create_bundle_quote_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_registration_quote_guard_candidate(text,jsonb,jsonb) to service_role;
grant execute on function public.create_bundle_quote_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb) to service_role;
