-- Isolated prospective held-group cancellation only. Requires exact hold/mixed/native Coser candidates first.
-- No historical row changes, no deletions, no auto cancellation, no provider sends. Feature disabled by default.
BEGIN;
ALTER TABLE bl_agreement_private.final_submission_readiness ADD COLUMN cancel_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE bl_agreement_private.submission_groups ADD COLUMN cancelled_at timestamptz,ADD COLUMN cancelled_by uuid,
 ADD CONSTRAINT submission_cancelled_exclusive CHECK((cancelled_at IS NULL)=(cancelled_by IS NULL) AND (cancelled_at IS NULL OR finalized_at IS NULL));

-- Explicit terminal state; preserve original proof/confirmation counters, never present cancellation as signed.
CREATE OR REPLACE FUNCTION bl_agreement_private.submission_group_projection(gid uuid,own_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare g bl_agreement_private.submission_groups%rowtype;n integer;c integer;p integer;own_state text;own_basis text;st text;
begin
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found then return null;end if;
 select count(*)::int,count(*) filter(where x.confirmed_at is not null)::int,count(*) filter(where x.confirmed_at is not null and q.mode='paper' and x.paper_reviewed_at is null)::int into n,c,p
 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid;
 if n<1 then raise exception 'Incomplete submission scope group' using errcode='23514';end if;
 if own_scope is not null then
  select case when x.confirmed_at is not null then 'confirmed' when q.scope_id is not null then 'ready-to-finalize' else 'unsigned' end,x.confirmation_source into own_state,own_basis
  from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and x.scope_id=own_scope;
  if not found then return null;end if;
 end if;
 st:=case when g.cancelled_at is not null then 'cancelled' when g.finalized_at is not null then 'finalized' when c<n then 'awaiting-signatures' else 'awaiting-paper-review' end;
 return jsonb_build_object('ok',true,'submissionGroupId',gid,'submissionKind',g.source_kind,'submissionState',st,'state',st,'agreementSigningPending',st NOT IN ('finalized','cancelled'),'agreementSigningComplete',st='finalized','ownState',own_state,'ownCompletionBasis',own_basis,'requiredCount',n,'confirmedCount',c,'remainingCount',n-c,'paperPendingCount',p);
end $f$;
CREATE OR REPLACE FUNCTION public.bl_agreement_candidate_submission_mine_status(t text,s text,a uuid) returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(bl_agreement_private.submission_group_projection(h.group_id,x.id)||jsonb_build_object('registrationId',x.registration_id,'role',x.role,'sessionId',x.session_id) order by x.registration_id,x.role),'[]'::jsonb)
 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id join bl_agreement_private.submission_groups g on g.id=h.group_id where (x.tenant,x.session_id,x.signer_id)=(t,s,a) and (x.enabled or g.cancelled_at is not null)
$f$;
-- Never permit a stale concurrent confirmation or any reactivation of the cancelled scopes.
CREATE FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_groups g WHERE g.id=OLD.group_id AND g.cancelled_at IS NOT NULL)
 AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Cancelled submission cannot be confirmed' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER bl_guard_cancelled_scope_confirmation BEFORE UPDATE ON bl_agreement_private.submission_group_scopes FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation();
CREATE FUNCTION bl_agreement_private.reject_cancelled_scope_child() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_scopes h JOIN bl_agreement_private.submission_groups g ON g.id=h.group_id WHERE h.scope_id=NEW.scope_id AND g.cancelled_at IS NOT NULL)
 THEN RAISE EXCEPTION 'Cancelled submission cannot start new signing activity' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER bl_cancelled_proof_insert BEFORE INSERT ON bl_agreement_private.signed_proofs FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_pending_challenge BEFORE INSERT OR UPDATE ON bl_agreement_private.pending_challenges FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_verified_challenge BEFORE INSERT OR UPDATE ON bl_agreement_private.verified_challenges FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_invite BEFORE INSERT OR UPDATE ON bl_agreement_private.signing_invites FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();

-- Keep the prior held/finance guards unchanged for every non-cancellation update. Only the exact internal marker permits
-- the two reviewed terminal transitions: pending review->cancelled; then pending marker true->false.
CREATE OR REPLACE FUNCTION bl_agreement_private.guard_held_registration() returns trigger language plpgsql security definer set search_path='' as $f$
declare gid uuid;finalized timestamptz;cancelled timestamptz;source_kind text;
begin
 if tg_op='UPDATE' then
  select g.id,g.finalized_at,g.cancelled_at,g.source_kind into gid,finalized,cancelled,source_kind from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.id);
  if found and cancelled is not null and finalized is null and current_setting('bl.final_submission_marker',true)=gid::text||':cancel' then
   if old.final_submission_pending=true and new.final_submission_pending=false and old.review_status='已取消'
      and (to_jsonb(new)-'updated_at'-'final_submission_pending') is not distinct from (to_jsonb(old)-'updated_at'-'final_submission_pending') then return new;end if;
   if old.final_submission_pending=true and new.final_submission_pending=true and old.review_status='待審核' and new.review_status='已取消' then
    if source_kind='coser' and new.payment_status=(case when old.total_amount=0 then '免費' else '免收' end)
       and (to_jsonb(new)-'updated_at'-'review_status'-'payment_status') is not distinct from (to_jsonb(old)-'updated_at'-'review_status'-'payment_status') then return new;end if;
    if source_kind in ('ordinary','bundle') and new.stall_number is null and new.seat_choice_status='released' and new.seat_choice_type is null and new.seat_hold_expires_at is null
       and (to_jsonb(new)-array['updated_at','review_status','stall_number','seat_choice_status','seat_choice_type','seat_hold_expires_at']) is not distinct from (to_jsonb(old)-array['updated_at','review_status','stall_number','seat_choice_status','seat_choice_type','seat_hold_expires_at']) then return new;end if;
   end if;
   raise exception 'Unreviewed cancellation mutation' using errcode='42501';
  end if;
 end if;
 if tg_op='UPDATE' and new.final_submission_pending is distinct from old.final_submission_pending then
  select g.id,g.finalized_at into gid,finalized from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.id);
  if not found or (to_jsonb(new)-'updated_at'-'final_submission_pending') is distinct from (to_jsonb(old)-'updated_at'-'final_submission_pending') or ((old.final_submission_pending is null and new.final_submission_pending=true and finalized is null and current_setting('bl.final_submission_marker',true)=gid::text||':open') or (old.final_submission_pending=true and new.final_submission_pending=false and finalized is not null and current_setting('bl.final_submission_marker',true)=gid::text||':finalize')) is distinct from true then raise exception 'Final submission marker is internal only' using errcode='42501';end if;
  return new;
 end if;
 if tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
CREATE OR REPLACE FUNCTION bl_agreement_private.guard_held_coser_entry() returns trigger language plpgsql security definer set search_path='' as $f$
declare gid uuid;cancelled timestamptz;
begin
 if tg_op='UPDATE' and old.contest_native_reg_id is not null then
  select g.id,g.cancelled_at into gid,cancelled from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.contest_native_reg_id);
  if found and cancelled is not null and current_setting('bl.final_submission_marker',true)=gid::text||':cancel'
  and old.status='pending' and new.status='cancelled' and old.stage_order is null and new.stage_order is null and old.checked_in_at is null and new.checked_in_at is null
  and (to_jsonb(new)-array['updated_at','status','actor_note']) is not distinct from (to_jsonb(old)-array['updated_at','status','actor_note']) then return new;end if;
 end if;
 if old.contest_native_reg_id is not null and (tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at')) then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.contest_native_reg_id);end if;
 return case when tg_op='DELETE' then old else new end;
end $f$;

-- Existing organizer action must fresh-authorize ALL affected session IDs before calling the mutation.
-- This service-only status returns identifiers/counts only; no contact, signature or historic proposal payload.
CREATE FUNCTION public.bl_agreement_candidate_pending_cancel_scope(p_t text,p_s text,p_r text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE g bl_agreement_private.submission_groups%rowtype;ses text[];members int;scopes int;confirmed int;signed int;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR nullif(p_s,'') IS NULL OR nullif(p_r,'') IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT z.* INTO g FROM bl_agreement_private.submission_group_members m JOIN bl_agreement_private.submission_groups z ON z.id=m.group_id WHERE (m.tenant,m.session_id,m.registration_id,z.tenant)=(p_t,p_s,p_r,p_t);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT array_agg(DISTINCT m.session_id ORDER BY m.session_id),count(*)::int INTO ses,members FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant=p_t;
 SELECT count(*)::int,count(*) FILTER(WHERE x.confirmed_at IS NOT NULL)::int,count(q.scope_id)::int INTO scopes,confirmed,signed FROM bl_agreement_private.submission_group_scopes x LEFT JOIN bl_agreement_private.signed_proofs q ON q.scope_id=x.scope_id WHERE x.group_id=g.id;
 RETURN jsonb_build_object('ok',true,'groupId',g.id,'sessionIds',ses,'memberCount',members,'requiredCount',scopes,'confirmedCount',confirmed,'signedCount',signed,'state',CASE WHEN g.cancelled_at IS NOT NULL THEN 'cancelled' WHEN g.finalized_at IS NOT NULL THEN 'finalized' WHEN confirmed<scopes THEN 'awaiting-signatures' ELSE 'awaiting-paper-review' END,'canCancel',g.cancelled_at IS NULL AND g.finalized_at IS NULL AND scopes>0 AND EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness r WHERE r.tenant=p_t AND r.cancel_enabled));
END $f$;

CREATE FUNCTION public.bl_agreement_candidate_cancel_pending_submission(p_t text,p_s text,p_r text,p_group uuid,p_sessions text[],p_expected_members integer,p_expected_scopes integer,p_expected_confirmed integer,p_expected_signed integer,p_actor uuid,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE g bl_agreement_private.submission_groups%rowtype;ses text[];members int;scopes int;z public.registrations%rowtype;k record;result jsonb;affected int;released int:=0;before_count int;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_group IS NULL OR p_actor IS NULL OR p_confirm IS DISTINCT FROM true OR p_expected_members<1 OR p_expected_scopes<1 THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness r WHERE r.tenant=p_t AND r.cancel_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','disabled');END IF;
 IF NOT EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_members m WHERE (m.group_id,m.tenant,m.session_id,m.registration_id)=(p_group,p_t,p_s,p_r)) THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 -- Signing commits and paper confirmation lock the scope before the group. Match that order for all scopes.
 PERFORM 1 FROM bl_agreement_private.signing_scopes x JOIN bl_agreement_private.submission_group_scopes h ON h.scope_id=x.id WHERE h.group_id=p_group ORDER BY x.id FOR UPDATE OF x;
 SELECT * INTO g FROM bl_agreement_private.submission_groups WHERE id=p_group AND tenant=p_t FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT array_agg(DISTINCT m.session_id ORDER BY m.session_id),count(*)::int INTO ses,members FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant=p_t;
 SELECT count(*)::int INTO scopes FROM bl_agreement_private.submission_group_scopes x WHERE x.group_id=g.id;
 IF ses IS DISTINCT FROM p_sessions OR members IS DISTINCT FROM p_expected_members OR scopes IS DISTINCT FROM p_expected_scopes OR EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant IS DISTINCT FROM p_t) THEN RETURN jsonb_build_object('ok',false,'code','stale');END IF;
 IF g.cancelled_at IS NOT NULL THEN RETURN bl_agreement_private.submission_group_projection(g.id)||jsonb_build_object('alreadyCancelled',true);END IF;
 IF g.finalized_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','finalized');END IF;
 IF p_expected_confirmed IS DISTINCT FROM (SELECT count(*)::int FROM bl_agreement_private.submission_group_scopes WHERE group_id=g.id AND confirmed_at IS NOT NULL) OR p_expected_signed IS DISTINCT FROM (SELECT count(*)::int FROM bl_agreement_private.submission_group_scopes h JOIN bl_agreement_private.signed_proofs q ON q.scope_id=h.scope_id WHERE h.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','stale-signing-state');END IF;
 PERFORM 1 FROM bl_agreement_private.pending_challenges o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.verified_challenges o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.signing_invites o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 -- Do not race a provider delivery that already owns a lease. Queue rows are retained, disabled scope prevents new delivery.
 PERFORM 1 FROM bl_agreement_private.otp_delivery_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id ORDER BY o.challenge_id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.signing_invite_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id ORDER BY o.invite_id FOR UPDATE OF o;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.otp_delivery_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id AND o.state='leased')
 OR EXISTS(SELECT 1 FROM bl_agreement_private.signing_invite_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id AND o.status='leased') THEN RETURN jsonb_build_object('ok',false,'code','delivery-in-progress');END IF;
 -- Stable capacity lock ordering matches existing market intake; Coser capacity is the entry status, not stalls.
 IF g.source_kind IN ('ordinary','bundle') THEN
  PERFORM 1 FROM public.sessions s WHERE s.tenant_id=p_t AND s.id=ANY(ses) ORDER BY s.id FOR UPDATE;
 ELSIF g.source_kind='coser' THEN
  PERFORM 1 FROM public.coser_event_config c WHERE c.tenant_id=p_t AND c.session_id=p_s FOR UPDATE;
 ELSE RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id ORDER BY r.session_id,r.id FOR UPDATE OF r;
 GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held member row missing' USING ERRCODE='23514';END IF;
 FOR z IN SELECT r.* FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id LOOP
  IF z.final_submission_pending IS DISTINCT FROM true OR z.review_status IS DISTINCT FROM '待審核' OR z.payment_status NOT IN ('未繳費','免費') OR coalesce(z.paid_amount,0)<>0 OR coalesce(z.transfer_status,'')<>'' OR coalesce((to_jsonb(z)->>'payment_report_amount')::numeric,0)<>0 OR nullif(to_jsonb(z)->>'payment_last5','') IS NOT NULL OR nullif(to_jsonb(z)->>'payment_reported_at','') IS NOT NULL OR coalesce(z.checkin_status,'') NOT IN ('','未報到') THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
  IF EXISTS(SELECT 1 FROM public.payments p WHERE p.tenant_id=p_t AND (p.reg_id=z.id OR p.registration_id=z.id)) THEN RETURN jsonb_build_object('ok',false,'code','finance-review-required');END IF;
  IF g.source_kind='coser' AND (z.stall_count IS DISTINCT FROM 0 OR z.coser_native_core_receipt_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.coser_entry e WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.contest_native_reg_id)=(p_t,z.session_id,z.coser_native_core_receipt_id,z.coser_native_core_kind,z.id) AND e.status='pending' AND e.contest_transfer_request IS NULL AND e.stage_order IS NULL AND e.checked_in_at IS NULL)) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
  IF g.source_kind IN ('ordinary','bundle') AND (z.stall_count IS NULL OR z.stall_count<1 OR z.coser_native_core_receipt_id IS NOT NULL) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_final_notice_outbox n WHERE n.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 IF g.source_kind='coser' AND EXISTS(SELECT 1 FROM public.coser_native_review_outbox n JOIN bl_agreement_private.submission_group_members m ON (n.tenant_id,n.session_id,n.registration_id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 -- No deletion: if unexpected formal daily assignments already exist, stop and reconcile manually.
 IF EXISTS(SELECT 1 FROM public.registration_day_seats d JOIN bl_agreement_private.submission_group_members m ON d.tenant_id=m.tenant AND d.registration_id=m.registration_id WHERE m.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','daily-seat-review-required');END IF;
 PERFORM 1 FROM public.stalls st JOIN bl_agreement_private.submission_group_members m ON st.tenant_id=m.tenant AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) WHERE m.group_id=g.id ORDER BY st.session_id,st.id FOR UPDATE OF st;
 IF EXISTS(SELECT 1 FROM public.stalls st JOIN bl_agreement_private.submission_group_members m ON st.tenant_id=m.tenant AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) WHERE m.group_id=g.id AND (g.source_kind='coser' OR st.session_id IS DISTINCT FROM m.session_id OR st.status IS DISTINCT FROM '預留' OR coalesce(nullif(st.reg_id,''),m.registration_id) IS DISTINCT FROM m.registration_id OR coalesce(nullif(st.registration_id,''),m.registration_id) IS DISTINCT FROM m.registration_id)) THEN RETURN jsonb_build_object('ok',false,'code','stall-review-required');END IF;
 IF g.source_kind IN ('ordinary','bundle') AND EXISTS(SELECT 1 FROM (SELECT r.session_id,sum(r.stall_count) amount FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id GROUP BY r.session_id) x LEFT JOIN public.sessions s ON (s.tenant_id,s.id)=(p_t,x.session_id) WHERE s.id IS NULL OR s.current_count IS NULL OR s.current_count<x.amount) THEN RETURN jsonb_build_object('ok',false,'code','capacity-review-required');END IF;
 UPDATE bl_agreement_private.submission_groups SET cancelled_at=clock_timestamp(),cancelled_by=p_actor WHERE id=g.id AND finalized_at IS NULL AND cancelled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Held cancellation lost' USING ERRCODE='23514';END IF;
 PERFORM set_config('bl.final_submission_marker',g.id::text||':cancel',true);
 UPDATE bl_agreement_private.otp_delivery_outbox o SET state='dead',envelope=null,lease_id=null,lease_until=null,completed_at=clock_timestamp() FROM bl_agreement_private.submission_group_scopes h WHERE h.group_id=g.id AND o.scope_id=h.scope_id AND o.state IN ('queued','retry');
 UPDATE bl_agreement_private.signing_invite_outbox o SET status='expired',envelope=null,lease_id=null,lease_until=null,completed_at=clock_timestamp() FROM bl_agreement_private.submission_group_scopes h WHERE h.group_id=g.id AND o.scope_id=h.scope_id AND o.status='pending';
 IF g.source_kind='coser' THEN
  FOR z IN SELECT r.* FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id ORDER BY r.id LOOP
   result:=public.coser_native_review(p_t,z.session_id,z.coser_native_core_receipt_id,z.coser_native_core_kind,'pending','cancelled',p_actor::text,'主辦明確取消未完成報名',null,null);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Canonical Coser cancellation conflict' USING ERRCODE='23514';END IF;
  END LOOP;
 ELSE
  FOR k IN SELECT r.session_id,sum(r.stall_count)::int amount FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id GROUP BY r.session_id ORDER BY r.session_id LOOP
   SELECT current_count INTO before_count FROM public.sessions WHERE tenant_id=p_t AND id=k.session_id AND current_count>=k.amount;
   IF NOT FOUND THEN RAISE EXCEPTION 'Held capacity release mismatch' USING ERRCODE='23514';END IF;
   result:=public.release_session_slot(p_t,k.session_id,k.amount);
   IF result->>'ok' IS DISTINCT FROM 'true' OR (result->>'released')::int IS DISTINCT FROM k.amount OR (result->>'new_count')::int IS DISTINCT FROM before_count-k.amount THEN RAISE EXCEPTION 'Held capacity release mismatch' USING ERRCODE='23514';END IF;
  END LOOP;
  UPDATE public.stalls st SET status='空閒',reg_id=null,registration_id=null,email=null,hold_time=null,seat_hold_expires_at=null,updated_at=clock_timestamp()
   FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (st.tenant_id,st.session_id)=(m.tenant,m.session_id) AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) AND st.status='預留';
  GET DIAGNOSTICS released=ROW_COUNT;
  UPDATE public.registrations r SET review_status='已取消',stall_number=null,seat_choice_status='released',seat_choice_type=null,seat_hold_expires_at=null FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) AND r.review_status='待審核' AND r.final_submission_pending;
  GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held registration cancellation mismatch' USING ERRCODE='23514';END IF;
 END IF;
 UPDATE public.registrations r SET final_submission_pending=false FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) AND r.review_status='已取消' AND r.final_submission_pending;
 GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held marker cancellation mismatch' USING ERRCODE='23514';END IF;
 PERFORM set_config('bl.final_submission_marker','',true);
 RETURN bl_agreement_private.submission_group_projection(g.id)||jsonb_build_object('alreadyCancelled',false,'releasedStalls',released);
END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation(),bl_agreement_private.reject_cancelled_scope_child() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_pending_cancel_scope(text,text,text),public.bl_agreement_candidate_cancel_pending_submission(text,text,text,uuid,text[],integer,integer,integer,integer,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_pending_cancel_scope(text,text,text),public.bl_agreement_candidate_cancel_pending_submission(text,text,text,uuid,text[],integer,integer,integer,integer,uuid,boolean) TO service_role;
COMMIT;
