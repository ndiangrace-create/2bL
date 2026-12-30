-- Isolated follow-up of native core submit.sql. No historical bulk updates.
BEGIN;
CREATE TABLE public.coser_native_review_outbox(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id text NOT NULL, session_id text NOT NULL, receipt_id uuid NOT NULL, kind text NOT NULL,
 registration_id text NOT NULL REFERENCES public.registrations(id), actor_id text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('accepted','rejected','supplement','paid')),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','accepted','rejected','unknown','superseded')),
 provider_id text, claimed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 FOREIGN KEY(tenant_id,session_id,receipt_id,kind) REFERENCES public.coser_entry(tenant_id,session_id,receipt_id,kind),
 CHECK((state='accepted')=(provider_id IS NOT NULL))
);
ALTER TABLE public.coser_native_review_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_review_outbox FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE ON TABLE public.coser_native_review_outbox TO service_role;
CREATE OR REPLACE FUNCTION public.coser_native_review(
 p_t text,p_s text,p_r uuid,p_k text,p_expected text,p_next text,p_actor text,p_note text,
 p_profile_id text,p_snapshot jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.coser_entry%rowtype; reg public.registrations%rowtype; res jsonb; notice uuid;
 previous_native text; next_native text; fee integer; new_payment text;
 current_profile text; profile public.payment_profiles%rowtype;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6'
 OR p_r IS NULL OR p_k NOT IN ('solo','duo','talent','debut','photographer') OR nullif(trim(p_actor),'') IS NULL
 OR p_expected NOT IN ('pending','supplement','accepted','rejected','cancelled')
 OR p_next NOT IN ('pending','supplement','accepted','rejected','cancelled')
 OR p_expected=p_next OR length(coalesce(p_note,''))>300 THEN
   RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,p_k) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','missing'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.coser_native_core_receipts WHERE
  (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,p_r,e.member_id)) THEN
    -- Legacy history is explicitly NOT migrated or modified by prospective review path.
    RETURN jsonb_build_object('ok',false,'code','legacy_receipt');
 END IF;
 SELECT * INTO reg FROM public.registrations WHERE
 (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) FOR UPDATE;
 fee:=CASE WHEN p_k IN ('solo','duo') THEN e.contest_fee_twd ELSE 0 END;
 IF NOT FOUND OR reg.id IS DISTINCT FROM 'REG-COSER-'||replace(p_r::text,'-','')||'-'||p_k
  OR reg.coser_native_core_receipt_id IS DISTINCT FROM p_r OR reg.coser_native_core_kind IS DISTINCT FROM p_k OR fee IS NULL OR reg.total_amount IS DISTINCT FROM fee OR reg.deposit<>0 OR reg.stall_count<>0 THEN
   RETURN jsonb_build_object('ok',false,'code','native-core-incomplete'); END IF;
 previous_native:=CASE p_expected WHEN 'pending' THEN '待審核' WHEN 'supplement' THEN '待補件'
  WHEN 'accepted' THEN '已錄取' WHEN 'rejected' THEN '不錄取' ELSE '已取消' END;
 next_native:=CASE p_next WHEN 'pending' THEN '待審核' WHEN 'supplement' THEN '待補件'
  WHEN 'accepted' THEN '已錄取' WHEN 'rejected' THEN '不錄取' ELSE '已取消' END;
 IF reg.review_status IS DISTINCT FROM previous_native OR e.status IS DISTINCT FROM p_expected THEN
   RETURN jsonb_build_object('ok',false,'code','stale'); END IF;
 IF coalesce(reg.paid_amount,0)<>0 OR reg.payment_status IN ('已繳費','付款待確認') OR e.contest_transfer_request IS NOT NULL THEN
   RETURN jsonb_build_object('ok',false,'code','finance-review-required'); END IF;
 new_payment:=CASE WHEN fee=0 THEN '免費' WHEN p_next IN ('rejected','cancelled') THEN '免收' ELSE '未繳費' END;
 IF EXISTS(SELECT 1 FROM public.coser_native_review_outbox WHERE registration_id=reg.id AND state='claimed' AND claimed_at>now()-interval '2 minutes') THEN RETURN jsonb_build_object('ok',false,'code','notification-in-progress'); END IF;

 IF p_next='accepted' AND fee>0 THEN
   IF p_profile_id IS NULL OR jsonb_typeof(p_snapshot) IS DISTINCT FROM 'object'
    OR p_snapshot->>'payment_profile_id' IS DISTINCT FROM p_profile_id
    OR p_snapshot->'allowed_methods'->>'bank' IS DISTINCT FROM 'true' THEN
      RETURN jsonb_build_object('ok',false,'code','profile-unavailable'); END IF;
   SELECT payment_profile_id INTO current_profile FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
   IF NOT FOUND OR (nullif(current_profile,'') IS NOT NULL AND current_profile<>p_profile_id) THEN
      RETURN jsonb_build_object('ok',false,'code','profile-changed'); END IF;
   SELECT * INTO profile FROM public.payment_profiles WHERE tenant_id=p_t AND id=p_profile_id AND is_enabled
    AND (nullif(current_profile,'') IS NOT NULL OR is_default) FOR SHARE;
   IF NOT FOUND OR profile.allowed_methods::jsonb->>'bank' IS DISTINCT FROM 'true' OR p_snapshot->'bank_account'->>'bankName' IS DISTINCT FROM coalesce(profile.bank_name,'') OR p_snapshot->'bank_account'->>'branchName' IS DISTINCT FROM coalesce(profile.bank_branch,'') OR p_snapshot->'bank_account'->>'accountName' IS DISTINCT FROM coalesce(profile.account_name,'') OR p_snapshot->'bank_account'->>'accountNumber' IS DISTINCT FROM coalesce(profile.bank_account,'') THEN
      RETURN jsonb_build_object('ok',false,'code','profile-unavailable'); END IF;
 END IF;
 -- Existing rule engine owns capacity and stage constraints, but cannot commit separately from native review status.
 PERFORM set_config('bl.coser_core_review',jsonb_build_array(p_t,p_s,p_r,p_k,p_expected,p_next)::text,true);
 res:=public.coser_review(p_t,p_s,p_r,p_k,p_expected,p_next,p_actor,p_note);
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RETURN res; END IF;
 UPDATE public.coser_native_review_outbox SET state='unknown',finished_at=now() WHERE registration_id=reg.id AND state='claimed';
 UPDATE public.coser_native_review_outbox SET state='superseded',finished_at=now() WHERE registration_id=reg.id AND state='pending';
 UPDATE public.registrations SET review_status=next_native,payment_status=new_payment,
   payment_profile_id=CASE WHEN p_next='accepted' AND fee>0 THEN p_profile_id ELSE payment_profile_id END,
   payment_profile_snapshot=CASE WHEN p_next='accepted' AND fee>0 THEN p_snapshot||jsonb_build_object('allowed_methods',jsonb_build_object('bank',true,'linepay',false,'card',false),'linepay','{}'::jsonb,'card','{}'::jsonb) ELSE payment_profile_snapshot END,
   payment_methods_allowed=CASE WHEN p_next='accepted' AND fee>0 THEN '{"bank":true}'::jsonb ELSE payment_methods_allowed END,
   payment_snapshot_created_at=CASE WHEN p_next='accepted' AND fee>0 THEN clock_timestamp() ELSE payment_snapshot_created_at END
 WHERE (tenant_id,session_id,id)=(p_t,p_s,reg.id);
 IF NOT FOUND THEN RAISE EXCEPTION 'native review lost'; END IF;
 IF p_next IN ('accepted','rejected','supplement') THEN
   INSERT INTO public.coser_native_review_outbox(tenant_id,session_id,receipt_id,kind,registration_id,actor_id,decision)
    VALUES(p_t,p_s,p_r,p_k,reg.id,p_actor,p_next) RETURNING id INTO notice;
 END IF;
 RETURN jsonb_build_object('ok',true,'registrationId',reg.id,'notificationId',notice);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_review(text,text,uuid,text,text,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_review(text,text,uuid,text,text,text,text,text,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.coser_native_claim_notice(p_t text,p_s text,p_n uuid,p_reg text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reg public.registrations%rowtype; outbox public.coser_native_review_outbox%rowtype; valid boolean;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_n IS NULL OR nullif(trim(p_actor),'') IS NULL
 THEN RETURN jsonb_build_object('ok',false,'code','scope'); END IF;
 SELECT * INTO reg FROM public.registrations WHERE (tenant_id,session_id,id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','missing'); END IF;
 SELECT * INTO outbox FROM public.coser_native_review_outbox WHERE
 (tenant_id,session_id,id,registration_id,actor_id)=(p_t,p_s,p_n,p_reg,p_actor) FOR UPDATE;
 IF NOT FOUND OR outbox.state<>'pending' THEN RETURN jsonb_build_object('ok',false,'code','not-pending'); END IF;
 valid:=CASE outbox.decision
 WHEN 'accepted' THEN reg.review_status='已錄取'
 WHEN 'rejected' THEN reg.review_status='不錄取'
 WHEN 'supplement' THEN reg.review_status='待補件'
 WHEN 'paid' THEN reg.review_status='已錄取' AND reg.payment_status='已繳費' AND reg.total_amount>0 AND reg.paid_amount=reg.total_amount
 ELSE false END;
 IF valid IS DISTINCT FROM true THEN
  UPDATE public.coser_native_review_outbox SET state='superseded',finished_at=now() WHERE id=p_n;
  RETURN jsonb_build_object('ok',false,'code','superseded');
 END IF;
 UPDATE public.coser_native_review_outbox SET state='claimed',claimed_at=now() WHERE id=p_n AND state='pending';
 RETURN jsonb_build_object('ok',FOUND);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_claim_notice(text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_claim_notice(text,text,uuid,text,text) TO service_role;
COMMIT;
