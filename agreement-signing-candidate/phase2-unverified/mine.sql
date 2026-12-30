-- Candidate own-session descriptor lookup, no signature image or contact metadata.
begin;
create function public.bl_agreement_candidate_mine(t text,s text,a uuid)
returns jsonb language sql security definer set search_path='' as $f$
 with own as (
  select q.registration_id,q.role,q.source_registration_created_at,bl_agreement_private.effective_paper_reason(q) as paper_required_reason,
    case when p.mode='electronic' then 'signed' when p.mode='paper' then 'paper' else 'unsigned' end as state
  from bl_agreement_private.signing_scopes q
  left join bl_agreement_private.signed_proofs p on p.scope_id=q.id
  where q.tenant=t and q.session_id=s and q.signer_id=a and q.enabled
  order by q.source_registration_created_at desc,q.registration_id,q.role
  limit 101
 ), counted as (select count(*) n from own)
 select jsonb_build_object('complete',(select n<=100 from counted),
 'records',coalesce(jsonb_agg(jsonb_build_object('registrationId',o.registration_id,'agreementSigningAvailable',true,
 'agreementSigningRole',o.role,'agreementSigningState',o.state,'electronicAllowed',o.paper_required_reason is null,'requiresGuardian',coalesce(o.paper_required_reason='guardian',false),'paperRequiredReason',o.paper_required_reason) order by o.source_registration_created_at desc,o.registration_id,o.role),'[]'::jsonb))
 from(select * from own limit 100)o;
$f$;
revoke all on function public.bl_agreement_candidate_mine(text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_mine(text,text,uuid) to service_role;
commit;
