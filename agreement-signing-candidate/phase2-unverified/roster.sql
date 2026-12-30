begin;
create function public.bl_agreement_candidate_roster_states(t text,s text,ids text[])
returns jsonb language sql security definer set search_path='' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('registrationId',q.registration_id,'role',q.role,
   'agreementState',case when p.mode='electronic' then 'signed' when p.mode='paper' then 'paper' else 'unsigned' end,'signer',jsonb_build_object('label',q.signer_label),'requiresGuardian',coalesce(bl_agreement_private.effective_paper_reason(q)='guardian',false),'paperRequiredReason',bl_agreement_private.effective_paper_reason(q))),'[]'::jsonb)
 from bl_agreement_private.signing_scopes q left join bl_agreement_private.signed_proofs p on p.scope_id=q.id
 where q.tenant=t and q.session_id=s and q.registration_id=any(ids)
 and cardinality(ids) between 1 and 100;
$f$;
revoke all on function public.bl_agreement_candidate_roster_states(text,text,text[]) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_roster_states(text,text,text[]) to service_role;
commit;
