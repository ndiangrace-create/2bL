-- Isolated candidate: only explicit authenticated owner reconfirmation of exact immutable scope document.
BEGIN;
ALTER TABLE bl_agreement_private.final_submission_readiness ADD COLUMN new_checkbox_enabled boolean NOT NULL DEFAULT false, ADD COLUMN existing_checkbox_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE bl_agreement_private.existing_checkbox_consents(
 scope_id uuid PRIMARY KEY REFERENCES bl_agreement_private.signing_scopes(id),
 group_id uuid NOT NULL REFERENCES bl_agreement_private.submission_groups(id),
 actor_id uuid NOT NULL,document jsonb NOT NULL,
 source text NOT NULL CHECK(source='member-checkbox-reconfirmation'),
 accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE bl_agreement_private.existing_checkbox_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.existing_checkbox_consents FROM public,anon,authenticated,service_role;
CREATE FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(p_t text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('ready',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and new_checkbox_enabled),'tenant',p_t,'kind','new-registration-checkbox','existingReady',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and existing_checkbox_enabled))
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(text) TO service_role;
create or replace function bl_agreement_private.maybe_finalize_submission(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
begin
 -- Caller holds group FOR UPDATE; transition one way. Guard reads committed pending conservatively.
 if exists(select 1 from bl_agreement_private.submission_group_scopes where group_id=gid)
 and not exists(select 1 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and not exists(select 1 from bl_agreement_private.existing_checkbox_consents c where c.scope_id=x.scope_id and c.group_id=x.group_id) and (x.confirmed_at is null or (q.scope_id is null and x.confirmation_source is distinct from 'organizer-physical-paper') or ((q.mode='paper' or x.confirmation_source='organizer-physical-paper') and x.paper_reviewed_at is null))) then
  perform bl_agreement_private.commit_deferred_bundle_merge(gid);
  update bl_agreement_private.submission_groups set finalized_at=coalesce(finalized_at,clock_timestamp()) where id=gid and finalized_at is null and cancelled_at is null;
  if found then
   perform set_config('bl.final_submission_marker',gid::text||':finalize',true);
   update public.registrations z set final_submission_pending=false from bl_agreement_private.submission_group_members m where m.group_id=gid and (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) and z.final_submission_pending=true;
   perform set_config('bl.final_submission_marker','',true);
   -- Restore intended original auto-approval only once, after every required signer actually completes.
   update public.registrations z set review_status=m.desired_review_status from bl_agreement_private.submission_group_members m where m.group_id=gid and m.desired_review_status is not null and (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) and z.review_status='待審核' and m.desired_review_status='已錄取';
   insert into bl_agreement_private.submission_final_notice_outbox(group_id,tenant,session_id,registration_id,kind)
    select gid,m.tenant,m.session_id,m.registration_id,'registration' from bl_agreement_private.submission_group_members m where m.group_id=gid and m.deferred_notice
    union all select gid,m.tenant,m.session_id,m.registration_id,'fastpass-approval' from bl_agreement_private.submission_group_members m where m.group_id=gid and m.deferred_approval_notice
   on conflict(tenant,registration_id,kind) do nothing;
  end if;
 end if;
end $f$;
CREATE OR REPLACE FUNCTION bl_agreement_private.submission_group_projection(gid uuid,own_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare g bl_agreement_private.submission_groups%rowtype;n integer;c integer;p integer;cb integer;own_state text;own_basis text;st text;
begin
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found then return null;end if;
 select count(*)::int,count(*) filter(where x.confirmed_at is not null or b.scope_id is not null)::int,count(*) filter(where x.confirmed_at is not null and q.mode='paper' and x.paper_reviewed_at is null and b.scope_id is null)::int,count(b.scope_id)::int into n,c,p,cb
 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id left join bl_agreement_private.existing_checkbox_consents b on b.scope_id=x.scope_id and b.group_id=x.group_id where x.group_id=gid;
 if n<1 then raise exception 'Incomplete submission scope group' using errcode='23514';end if;
 if own_scope is not null then
  select case when b.scope_id is not null then 'confirmed' when x.confirmed_at is not null then 'confirmed' when q.scope_id is not null then 'ready-to-finalize' else 'unsigned' end,case when b.scope_id is not null then 'member-checkbox-reconfirmation' else x.confirmation_source end into own_state,own_basis
  from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id left join bl_agreement_private.existing_checkbox_consents b on b.scope_id=x.scope_id and b.group_id=x.group_id where x.group_id=gid and x.scope_id=own_scope;
  if not found then return null;end if;
 end if;
 st:=case when g.cancelled_at is not null then 'cancelled' when g.finalized_at is not null then 'finalized' when c<n then 'awaiting-signatures' else 'awaiting-paper-review' end;
 return jsonb_build_object('ok',true,'submissionGroupId',gid,'submissionKind',g.source_kind,'submissionState',st,'state',st,'agreementSigningPending',st NOT IN ('finalized','cancelled'),'agreementSigningComplete',st='finalized' and cb=0,'registrationAgreementConsentAccepted',st='finalized' and cb>0,'checkboxConsentCount',cb,'pendingCheckboxConsentConfirmed',own_basis='member-checkbox-reconfirmation','ownState',own_state,'ownCompletionBasis',own_basis,'requiredCount',n,'confirmedCount',c,'remainingCount',n-c,'paperPendingCount',p);
end $f$;
CREATE FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(t text,s text,r text,k text,a uuid,rev text,confirmed boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE sc bl_agreement_private.signing_scopes%ROWTYPE;gid uuid;g bl_agreement_private.submission_groups%ROWTYPE;
BEGIN
 IF t IS DISTINCT FROM 'tuibile' OR a IS NULL OR rev IS NULL OR confirmed IS DISTINCT FROM true THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=t AND existing_checkbox_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT x.* INTO sc FROM bl_agreement_private.signing_scopes x WHERE (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) AND x.enabled AND x.document->>'revision'=rev;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT group_id INTO gid FROM bl_agreement_private.submission_group_scopes WHERE scope_id=sc.id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT * INTO STRICT g FROM bl_agreement_private.submission_groups WHERE id=gid AND tenant=t FOR UPDATE;
 IF g.cancelled_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','cancelled');END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.existing_checkbox_consents b WHERE (b.scope_id,b.group_id,b.actor_id,b.document)=(sc.id,gid,a,sc.document)) THEN RETURN bl_agreement_private.submission_group_projection(gid,sc.id);END IF;
 IF g.finalized_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 -- Explicit checkbox is not guardian authorization. Keep actual guardian verification required.
 IF bl_agreement_private.effective_paper_reason(sc)='guardian' THEN RETURN jsonb_build_object('ok',false,'code','guardian-confirmation-required');END IF;
 IF NOT EXISTS(SELECT 1 FROM public.registrations z JOIN bl_agreement_private.submission_group_members m ON (m.tenant,m.session_id,m.registration_id)=(z.tenant_id,z.session_id,z.id) WHERE m.group_id=gid AND (z.tenant_id,z.session_id,z.id)=(t,s,r) AND z.final_submission_pending IS TRUE AND z.review_status='待審核' AND z.payment_status IN ('未繳費','免費')) THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 INSERT INTO bl_agreement_private.existing_checkbox_consents(scope_id,group_id,actor_id,document,source) VALUES(sc.id,gid,a,sc.document,'member-checkbox-reconfirmation');
 PERFORM bl_agreement_private.maybe_finalize_submission(gid);
 RETURN bl_agreement_private.submission_group_projection(gid,sc.id);
EXCEPTION WHEN SQLSTATE '55000' THEN
 IF SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' THEN RETURN jsonb_build_object('ok',false,'code','mixed-bundle-conflict');END IF;
 RAISE;
END $f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(text,text,text,text,uuid,text,boolean) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(text,text,text,text,uuid,text,boolean) TO service_role;
CREATE FUNCTION public.bl_agreement_candidate_existing_checkbox_status(t text,s text,r text,k text,a uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('ok',true,'allowed',exists(
 SELECT 1 FROM bl_agreement_private.signing_scopes sc JOIN bl_agreement_private.submission_group_scopes gs ON gs.scope_id=sc.id JOIN bl_agreement_private.submission_groups g ON g.id=gs.group_id
 JOIN public.registrations z ON (z.tenant_id,z.session_id,z.id)=(sc.tenant,sc.session_id,sc.registration_id)
 WHERE (sc.tenant,sc.session_id,sc.registration_id,sc.role,sc.signer_id)=(t,s,r,k,a) AND sc.enabled AND g.finalized_at IS NULL AND g.cancelled_at IS NULL AND z.final_submission_pending IS TRUE AND z.review_status='待審核' AND z.payment_status IN ('未繳費','免費')
 AND bl_agreement_private.effective_paper_reason(sc) IS DISTINCT FROM 'guardian'
 AND EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=t AND existing_checkbox_enabled)))
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_existing_checkbox_status(text,text,text,text,uuid) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_existing_checkbox_status(text,text,text,text,uuid) TO service_role;
-- Prevent stale prior Worker creating new held groups while preserving all old read/final/cancel operations.
CREATE FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=NEW.tenant AND new_checkbox_enabled) THEN RAISE EXCEPTION 'New registration uses checkbox consent; refresh the form' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation() FROM public,anon,authenticated,service_role;
CREATE TRIGGER bl_guard_new_checkbox_hold_creation BEFORE INSERT ON bl_agreement_private.submission_groups FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation();
COMMIT;
