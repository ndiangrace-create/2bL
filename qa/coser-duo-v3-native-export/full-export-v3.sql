-- Isolated owner export extension. Existing service-only scoped snapshot retained unchanged.
begin;
create function public.coser_full_export_snapshot_v3(p_t text,p_s text,p_kind text,p_actor text) returns jsonb
language plpgsql security definer set search_path='' stable as $f$
declare v jsonb; row_data jsonb; marker record; held boolean; output_rows jsonb:='[]'::jsonb;
begin
 v:=public.coser_full_export_snapshot(p_t,p_s,p_kind,p_actor);
 if v->>'tenant' is distinct from p_t or v->>'sessionId' is distinct from p_s or v->'complete' is distinct from 'true'::jsonb or jsonb_typeof(v->'rows') is distinct from 'array' or (v->>'total')::bigint<>jsonb_array_length(v->'rows') then raise exception 'invalid export snapshot';end if;
 for row_data in select value from jsonb_array_elements(v->'rows') loop
  select r.final_submission_pending into held from public.registrations r join public.coser_entry e
   on (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.contest_native_reg_id,e.receipt_id,e.kind)
   where (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,(row_data->>'receipt')::uuid,row_data->>'kind')
   and r.id='REG-COSER-'||replace((row_data->>'receipt')::uuid::text,'-','')||'-'||(row_data->>'kind');
  if held is true then row_data:=row_data||jsonb_build_object('submissionPending',true);end if;
  if row_data->>'kind'='duo' and row_data->'payloadAvailable'='true'::jsonb then
   select x.*,r.tenant_id as mapped_t into marker from bl_agreement_private.duo_representative_receipt x 
    left join public.registrations r on (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(x.tenant,x.session_id,x.registration_id,x.receipt_id,'duo')
    where (x.tenant,x.session_id,x.receipt_id)=(p_t,p_s,(row_data->>'receipt')::uuid);
   if found then
    if marker.mapped_t is distinct from p_t or marker.rule_version is distinct from row_data->>'ruleVersion' or marker.declaration->>'version' is distinct from 'duo-representative-v3-20261231' or marker.declaration->'accepted' is distinct from 'true'::jsonb or marker.declaration->'agreement'->>'version' is distinct from '261231-1' or jsonb_typeof(marker.declaration->'guardianPaperRequired') is distinct from 'boolean' then raise exception 'invalid representative scope or evidence';end if;
    row_data:=row_data||jsonb_build_object('agreementVersion',marker.declaration->'agreement'->>'version','duoRepresentativeConsent',jsonb_build_object('accepted',true,'version',marker.declaration->>'version','acceptedAt',marker.accepted_at,'guardianPaperRequired',marker.declaration->'guardianPaperRequired'));
   end if;
  end if;
  output_rows:=output_rows||jsonb_build_array(row_data);
 end loop;
 return jsonb_set(v,'{rows}',output_rows,false);
end $f$;
revoke all on function public.coser_full_export_snapshot_v3(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.coser_full_export_snapshot_v3(text,text,text,text) to service_role;
commit;
