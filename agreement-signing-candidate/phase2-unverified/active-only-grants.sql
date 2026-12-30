-- Candidate active-only grant narrowing, run ONLY after reviewed additive signing migrations.
-- No existing production function/table ACL is touched. These names are newly introduced candidate helpers.
-- Active atomic wrappers and private queue use security-definer owner context; callers cannot stage detached legacy work.
begin;
revoke execute on function public.bl_agreement_candidate_stage_native(jsonb) from service_role;
revoke execute on function public.bl_agreement_candidate_issue_invite(uuid,uuid,uuid,text) from service_role;
revoke execute on function public.bl_agreement_candidate_coser_receive(text,text,text,uuid,text,jsonb,jsonb) from service_role;
revoke execute on function public.bl_agreement_candidate_coser_receive_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb) from service_role;
-- Only active durable-mail Coser receipt wrappers are enabled in reviewed active integration.
revoke execute on function public.bl_agreement_candidate_coser_receive_active(text,text,text,uuid,text,jsonb,jsonb) from service_role;
revoke execute on function public.bl_agreement_candidate_coser_priced_receive_active(text,text,text,uuid,text,jsonb,uuid,jsonb) from service_role;
commit;
