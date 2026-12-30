-- Additive compatibility wrappers for metadata-confirmed existing native RPC signatures.
-- Candidate only; original functions are never replaced. Require private-proof.sql/native-link.sql first.
begin;
create function bl_agreement_private.stage_atomic_plans(t text,rows jsonb,plans jsonb,expected_email text default null)
returns uuid[] language plpgsql security definer set search_path='' as $f$
declare j jsonb; n int; staged uuid[]:='{}';
begin
 if jsonb_typeof(rows) is distinct from 'array' or jsonb_typeof(plans) is distinct from 'array' or jsonb_array_length(plans)>100 then
  raise exception 'Invalid agreement scope plan' using errcode='23514';end if;
 select count(distinct x->>'registrationId') into n from jsonb_array_elements(plans) x;
 if n<>jsonb_array_length(plans) then raise exception 'Duplicate agreement scope plan' using errcode='23514';end if;
 for j in select value from jsonb_array_elements(plans) loop
  if j->>'tenant' is distinct from t or (expected_email is not null and lower(btrim(j->>'expectedEmail')) is distinct from lower(btrim(expected_email)))
    or not exists(select 1 from jsonb_array_elements(rows) x where x->>'id'=j->>'registrationId' and x->>'tenant_id'=t and x->>'session_id'=j->>'sessionId'
     and lower(btrim(x->>'email'))=lower(btrim(j->>'expectedEmail'))) then
    raise exception 'Agreement plan not in new registration rows' using errcode='23514';
  end if;
  -- Preserve actual native idempotent replay path. Existing row is never staged or backfilled.
  if exists(select 1 from public.registrations r where r.id=j->>'registrationId' and r.tenant_id=t) then
   if not exists(select 1 from public.registrations r where r.id=j->>'registrationId' and r.tenant_id=t
      and r.session_id=j->>'sessionId' and lower(btrim(r.email))=lower(btrim(j->>'expectedEmail'))) then
    raise exception 'Existing registration does not match signer' using errcode='23514';end if;
   continue;
  end if;
  if not public.bl_agreement_candidate_stage_native(j) then raise exception 'Agreement scope not staged' using errcode='23514';end if;
  staged:=array_append(staged,(j->>'id')::uuid);
 end loop;
 return staged;
end $f$;
create function bl_agreement_private.assert_atomic_plans(t text,plans jsonb)
returns void language plpgsql security definer set search_path='' as $f$
declare j jsonb;
begin
 for j in select value from jsonb_array_elements(plans) loop
  if not exists(select 1 from bl_agreement_private.signing_scopes x where x.id=(j->>'id')::uuid and x.tenant=t
    and x.session_id=j->>'sessionId' and x.registration_id=j->>'registrationId' and x.role='registrant'
    and x.signer_id=(j->>'signerId')::uuid and x.document=j->'agreement' and x.enabled)
   or exists(select 1 from bl_agreement_private.native_scope_queue x where x.id=(j->>'id')::uuid) then
   raise exception 'Native receipt did not commit exact agreement scope' using errcode='23514';end if;
 end loop;
end $f$;
revoke all on function bl_agreement_private.stage_atomic_plans(text,jsonb,jsonb,text),bl_agreement_private.assert_atomic_plans(text,jsonb) from public,anon,authenticated,service_role;

-- No plan (disabled or no agreement) delegates exactly to existing behavior.
-- New scope rows can only be attached by actual INSERT trigger in this same transaction;
-- failure leaves no staged queue and rolls back all native receipt/capacity/finance changes.
create function public.bl_agreement_candidate_commit_market(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_signing_plans jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; staged_ids uuid[];
begin
 if p_signing_plans='[]'::jsonb then return public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);end if;
 begin
  staged_ids:=bl_agreement_private.stage_atomic_plans(p_tenant_id,
    (select coalesce(jsonb_agg(x->'row'),'[]'::jsonb) from jsonb_array_elements(p_entries) x where x->'manual' is null),p_signing_plans,p_email);
  saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
  if saved->>'ok'='false' then raise exception 'BL_SIGNING_NATIVE_REJECT' using errcode='P2A01';end if;
  if saved->>'ok' is distinct from 'true' then raise exception 'Unknown native commit response' using errcode='23514';end if;
  if saved->>'replayed'='true' then
   if exists(select 1 from bl_agreement_private.signing_scopes sc where sc.id=any(staged_ids)) then
    raise exception 'Replay unexpectedly created a new agreement scope' using errcode='23514';end if;
   delete from bl_agreement_private.native_scope_queue q where q.id=any(staged_ids);
   return saved;
  end if;
  perform bl_agreement_private.assert_atomic_plans(p_tenant_id,p_signing_plans);
  return saved;
 exception when sqlstate 'P2A01' then
  if saved->>'ok'='false' then return saved;end if;raise;
 end;
end $f$;
create function public.bl_agreement_candidate_commit_bundle(p_tenant_id text,p_bundle_group_id text,p_rows jsonb,p_merges jsonb,p_signing_plans jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; staged_ids uuid[];
begin
 if p_signing_plans='[]'::jsonb then return public.create_bundle_registrations_atomic(p_tenant_id,p_bundle_group_id,p_rows,p_merges);end if;
 begin
  staged_ids:=bl_agreement_private.stage_atomic_plans(p_tenant_id,p_rows,p_signing_plans,null);
  saved:=public.create_bundle_registrations_atomic(p_tenant_id,p_bundle_group_id,p_rows,p_merges);
  if saved->>'ok'='false' then raise exception 'BL_SIGNING_NATIVE_REJECT' using errcode='P2A01';end if;
  if saved->>'ok' is distinct from 'true' then raise exception 'Unknown native bundle response' using errcode='23514';end if;
  perform bl_agreement_private.assert_atomic_plans(p_tenant_id,p_signing_plans);
  return saved;
 exception when sqlstate 'P2A01' then
  if saved->>'ok'='false' then return saved;end if;raise;
 end;
end $f$;
revoke all on function public.bl_agreement_candidate_commit_market(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_commit_bundle(text,text,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_commit_market(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_commit_bundle(text,text,jsonb,jsonb,jsonb) to service_role;
commit;
