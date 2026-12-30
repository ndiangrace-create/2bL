-- Candidate atomic invitation attachment to verified active receipt wrappers.
-- Require invite-outbox.sql and active-coser-compat.sql.
begin;
create function bl_agreement_private.active_attach_delivery(t text,s text,saved jsonb,deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare rid text; n int; d jsonb;
begin
 if jsonb_typeof(deliveries) is distinct from 'array' or jsonb_array_length(deliveries)>1 then raise exception 'Invalid invitation plan' using errcode='23514';end if;
 if not coalesce((saved->>'ok')::boolean,false) or coalesce((saved->>'replayed')::boolean,false) then return saved;end if;
 rid:=saved->>'receipt';
 select count(*) into n from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid and x.role in ('duo-1','duo-2');
 if (n=2 and jsonb_array_length(deliveries)<>1) or (n=0 and jsonb_array_length(deliveries)<>0) then
  raise exception 'Duo invitation and signer scopes must commit together' using errcode='23514';end if;
 for d in select value from jsonb_array_elements(deliveries) loop
  if d->>'tenant' is distinct from t or d->>'sessionId' is distinct from s or not exists(
    select 1 from bl_agreement_private.signing_scopes x where x.id=(d->>'scopeId')::uuid and x.tenant=t and x.session_id=s and x.registration_id=rid)
    or not bl_agreement_private.queue_invite(d) then raise exception 'Invalid receipt invitation scope' using errcode='23514';end if;
 end loop;
 return saved;
end $f$;
revoke all on function bl_agreement_private.active_attach_delivery(text,text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.bl_agreement_candidate_coser_receive_active_with_mail(t text,s text,m text,req uuid,h text,entries jsonb,plans jsonb,deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
begin
 return bl_agreement_private.active_attach_delivery(t,s,
  bl_agreement_private.coser_receive_active(t,s,m,req,h,entries,plans,false,null),deliveries);
end $f$;
create function public.bl_agreement_candidate_coser_priced_receive_active_with_mail(p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,p_signing_plans jsonb,p_deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
begin
 return bl_agreement_private.active_attach_delivery(p_t,p_s,
  bl_agreement_private.coser_receive_active(p_t,p_s,p_m,p_req,p_h,p_entries,p_signing_plans,true,p_price_revision),p_deliveries);
end $f$;
revoke all on function public.bl_agreement_candidate_coser_receive_active_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb),public.bl_agreement_candidate_coser_priced_receive_active_with_mail(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_receive_active_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb),public.bl_agreement_candidate_coser_priced_receive_active_with_mail(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb) to service_role;
commit;
