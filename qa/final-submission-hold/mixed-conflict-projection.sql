-- Exact narrow response for deferred mixed bundle quote drift; all other errors propagate.
BEGIN;
create or replace function public.bl_agreement_candidate_finalize_submission(t text,s text,r text,k text,a uuid,rev text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) and x.enabled and x.document->>'revision'=rev;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode in ('electronic','paper')) then return jsonb_build_object('ok',false,'code','signature-required');end if;
 update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'signer-final') where scope_id=sc;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
exception when sqlstate '55000' then
 if SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' then return jsonb_build_object('ok',false,'code','mixed-bundle-conflict');end if;
 raise;
end $f$;
-- Worker must fresh-verify exact organizer owner/superadmin session scope before and after this private mutation.
-- Paper review records actual organizer verification, never creates an electronic or guardian signature.
create or replace function public.bl_agreement_candidate_verify_submission_paper(t text,s text,r text,k text,admin_actor uuid,paper_verified boolean,expected_revision text,expected_proof_state text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 if admin_actor is null or paper_verified is distinct from true or expected_proof_state not in ('paper','unsigned') or expected_revision is null then return jsonb_build_object('ok',false,'code','unavailable');end if;
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role)=(t,s,r,k) and x.enabled and x.document->>'revision'=expected_revision for update of x;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if (case when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='paper') then 'paper' when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then 'signed' else 'unsigned' end) is distinct from expected_proof_state then return jsonb_build_object('ok',false,'code','stale');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q join bl_agreement_private.submission_group_scopes h on h.scope_id=q.scope_id where q.scope_id=sc and q.mode='paper' and h.confirmed_at is not null) then
  update bl_agreement_private.submission_group_scopes set paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 elsif not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc) and exists(select 1 from bl_agreement_private.signing_scopes x where x.id=sc and bl_agreement_private.effective_paper_reason(x) in ('guardian','identity-unverified','shared-contact')) then
  -- Actual verified physical paper from paper-required person / guardian, never represented as an electronic proof.
  update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'organizer-physical-paper'),paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 else return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
exception when sqlstate '55000' then
 if SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' then return jsonb_build_object('ok',false,'code','mixed-bundle-conflict');end if;
 raise;
end $f$;
COMMIT;
