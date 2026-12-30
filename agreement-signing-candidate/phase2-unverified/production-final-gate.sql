-- Final production migration security assertions, do not apply without explicit approved rollout.
begin;
-- Only current native atomic wrapper may create native signing preparation; no direct client or generic RPC staging.
revoke all on function public.bl_agreement_candidate_stage_native(jsonb) from service_role;
do $gate$
begin
 if to_regprocedure('public.bl_agreement_candidate_coser_receive(text,text,text,uuid,text,jsonb,jsonb)') is not null
 or to_regprocedure('public.bl_agreement_candidate_coser_receive_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb)') is not null then
  raise exception 'retired Coser signature wrapper present; do not enable rollout';
 end if;
 if not exists(select 1 from bl_agreement_private.production_readiness r where r.tenant='tuibile' and r.revision='2bl-signing-production-v1-20261231' and not r.enabled) then
  raise exception 'formal signature readiness must begin disabled';
 end if;
end $gate$;
commit;
