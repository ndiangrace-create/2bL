-- Apply only after private invite queue and production readiness migration installed.
begin;
create function public.bl_agreement_candidate_invite_mail_lease_ready(t text,s text,l uuid) returns jsonb
language plpgsql security definer set search_path='' as $f$
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then return null;end if;
 perform 1 from bl_agreement_private.production_readiness z where z.tenant=t and z.enabled for share;
 if not found then return null;end if;
 return public.bl_agreement_candidate_invite_mail_lease(t,s,l);
end $f$;
create function public.bl_agreement_candidate_invite_mail_finish_ready(t text,s text,i uuid,l uuid,outcome text) returns boolean
language plpgsql security definer set search_path='' as $f$
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then return false;end if;
 -- Finalize the prior lease even after disable to prevent duplicate delivery on recovery.
 return public.bl_agreement_candidate_invite_mail_finish(t,s,i,l,outcome);
end $f$;
revoke all on function public.bl_agreement_candidate_invite_mail_lease_ready(text,text,uuid),public.bl_agreement_candidate_invite_mail_finish_ready(text,text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_invite_mail_lease_ready(text,text,uuid),public.bl_agreement_candidate_invite_mail_finish_ready(text,text,uuid,uuid,text) to service_role;
revoke all on function public.bl_agreement_candidate_invite_mail_lease(text,text,uuid),public.bl_agreement_candidate_invite_mail_finish(text,text,uuid,uuid,text) from service_role;
revoke all on function public.bl_agreement_candidate_issue_invite(uuid,uuid,uuid,text) from service_role;
commit;
