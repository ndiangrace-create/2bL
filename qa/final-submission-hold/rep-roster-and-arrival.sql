-- Read projections and actual guardian-paper safety at dated arrival, only for new representative records.
BEGIN;
create function bl_agreement_private.project_duo_rep_rows(t text,s text,original jsonb,p_array text) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare x jsonb;d bl_agreement_private.duo_representative_receipt%rowtype;out_rows jsonb:='[]'::jsonb;marker jsonb;guardian_verified boolean;
begin
 if jsonb_typeof(original->p_array) is distinct from 'array' then return original;end if;
 for x in select value from jsonb_array_elements(original->p_array) loop
  if x->>'kind'='duo' then
   select * into d from bl_agreement_private.duo_representative_receipt q where (q.tenant,q.session_id,q.registration_id)=(t,s,x->>'registrationId');
   if found then
    marker:=public.bl_agreement_candidate_duo_rep_status(t,s,d.receipt_id);
    x:=x||jsonb_build_object('duoRepresentativeAccepted',true,'duoRepresentativeConsent',marker);
    if p_array='rows' and x->>'role' in ('duo-1','duo-2') then
     select a.guardian_paper_verified into guardian_verified from public.coser_native_dated_arrivals a where (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(t,s,d.registration_id,x->>'activityDate',x->>'role');
     x:=x||jsonb_build_object('guardianRequiredForRole',(d.declaration->'guardianRoles') ? (x->>'role'),'guardianPaperVerified',coalesce(guardian_verified,false));
    end if;
   end if;
  end if;
  out_rows:=out_rows||jsonb_build_array(x);
 end loop;
 return original||jsonb_build_object(p_array,out_rows);
end $f$;
alter table public.coser_native_dated_arrivals add column guardian_paper_verified boolean;
create function public.coser_native_staff_roster_rep(p_t text,p_s text,p_onsite boolean) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(p_t,p_s,public.coser_native_staff_roster_held(p_t,p_s,p_onsite),'entries')
$f$;
create function public.coser_native_read_mine_rep(t text,s text,m text) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(t,s,public.coser_native_read_mine_held(t,s,m),'entries')
$f$;
create function public.coser_native_date_roster_rep(p_t text,p_s text,p_date text) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(p_t,p_s,public.coser_native_date_roster(p_t,p_s,p_date),'rows')
$f$;
create function bl_agreement_private.guard_rep_guardian_arrival() returns trigger language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;provided boolean;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(new.tenant_id,new.session_id,new.registration_id);
 if not found then
  if new.guardian_paper_verified is not null then raise exception 'Guardian verification only for representative-v3 records' using errcode='23514';end if;
  return new;
 end if;
 required:=(d.declaration->'guardianRoles') ? new.person_role;
 provided:=current_setting('bl.duo_rep_guardian',true) is not distinct from jsonb_build_array(new.tenant_id,new.session_id,new.registration_id,new.activity_date,new.person_role,new.actor_id)::text;
 if new.checked_in_at is not null and required and not provided then raise exception 'Actual guardian-paper verification required' using errcode='42501';end if;
 new.guardian_paper_verified:=case when new.checked_in_at is not null and required then true else null end;
 return new;
end $f$;
create trigger guard_rep_guardian_arrival before insert or update on public.coser_native_dated_arrivals for each row execute function bl_agreement_private.guard_rep_guardian_arrival();
create function public.coser_native_mark_arrival_rep(p_t text,p_s text,p_reg text,p_role text,p_date text,p_checked boolean,p_expected uuid,p_actor text,p_identity boolean,p_onsite_signature boolean,p_guardian_verified boolean)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;result jsonb;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(p_t,p_s,p_reg);
 required:=found and (d.declaration->'guardianRoles') ? p_role;
 if p_guardian_verified is null then return jsonb_build_object('ok',false,'code','invalid');end if;
 if p_checked and required and p_guardian_verified is distinct from true then return jsonb_build_object('ok',false,'code','guardian-paper-required');end if;
 if p_checked and required and p_guardian_verified then perform set_config('bl.duo_rep_guardian',jsonb_build_array(p_t,p_s,p_reg,p_date,p_role,p_actor)::text,true);end if;
 result:=public.coser_native_mark_arrival(p_t,p_s,p_reg,p_role,p_date,p_checked,p_expected,p_actor,p_identity,p_onsite_signature);
 perform set_config('bl.duo_rep_guardian','',true);
 if result->>'ok'='true' and required then
  if p_checked and not exists(select 1 from public.coser_native_dated_arrivals a where (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(p_t,p_s,p_reg,p_date,p_role) and a.checked_in_at is not null and a.guardian_paper_verified is true) then raise exception 'Guardian evidence mismatch' using errcode='23514';end if;
  result:=result||jsonb_build_object('guardianPaperVerified',p_checked);
 end if;
 return result;
end $f$;
revoke all on function bl_agreement_private.project_duo_rep_rows(text,text,jsonb,text),bl_agreement_private.guard_rep_guardian_arrival() from public,anon,authenticated,service_role;
revoke all on function public.coser_native_staff_roster_rep(text,text,boolean),public.coser_native_read_mine_rep(text,text,text),public.coser_native_date_roster_rep(text,text,text),public.coser_native_mark_arrival_rep(text,text,text,text,text,boolean,uuid,text,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.coser_native_staff_roster_rep(text,text,boolean),public.coser_native_read_mine_rep(text,text,text),public.coser_native_date_roster_rep(text,text,text),public.coser_native_mark_arrival_rep(text,text,text,text,text,boolean,uuid,text,boolean,boolean,boolean) to service_role;
COMMIT;
