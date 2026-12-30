-- Candidate atomic prospective native Coser cutover. No historical mutation, no mail/payment execution.
BEGIN;
-- Formal rollout prerequisite: the exact Coser intake must be closed, no active legacy receipt.
DO $cutover$
DECLARE closed boolean;
BEGIN
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Coser native settings missing'; END IF;
 SELECT NOT accepting INTO closed FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') FOR UPDATE;
 IF NOT FOUND OR closed IS DISTINCT FROM true THEN RAISE EXCEPTION 'Coser intake must be closed'; END IF;
 IF EXISTS(SELECT 1 FROM public.coser_entry WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') AND status IN ('pending','supplement','accepted'))
 THEN RAISE EXCEPTION 'active historical Coser entry; reconcile before migration'; END IF;
END $cutover$;




-- submit.sql

ALTER TABLE public.registrations ADD COLUMN coser_native_core_receipt_id uuid,
 ADD COLUMN coser_native_core_kind text,
 ADD CONSTRAINT registrations_coser_native_core_shape CHECK(
 (coser_native_core_receipt_id IS NULL AND coser_native_core_kind IS NULL) OR
 (coser_native_core_receipt_id IS NOT NULL AND coser_native_core_kind IS NOT NULL
  AND tenant_id IS NOT DISTINCT FROM 'tuibile' AND session_id IS NOT DISTINCT FROM 'SES_46f5567c897d42a181d6'
  AND coser_native_core_kind IN ('solo','duo','talent','debut','photographer')
  AND id='REG-COSER-'||replace(coser_native_core_receipt_id::text,'-','')||'-'||coser_native_core_kind)),
 ADD CONSTRAINT registrations_coser_native_core_entry_fk FOREIGN KEY(tenant_id,session_id,coser_native_core_receipt_id,coser_native_core_kind)
 REFERENCES public.coser_entry(tenant_id,session_id,receipt_id,kind);
CREATE UNIQUE INDEX registrations_coser_native_core_entry_unique ON public.registrations
 (tenant_id,session_id,coser_native_core_receipt_id,coser_native_core_kind) WHERE coser_native_core_receipt_id IS NOT NULL;
CREATE TABLE public.coser_native_core_receipts (
 tenant_id text NOT NULL, session_id text NOT NULL, member_id text NOT NULL, request_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'), receipt_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,session_id,member_id,request_id),
 UNIQUE(tenant_id,session_id,receipt_id),
 FOREIGN KEY(tenant_id,session_id,receipt_id,member_id)
   REFERENCES public.coser_receipt(tenant_id,session_id,id,member_id)
);
ALTER TABLE public.coser_native_core_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_core_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.coser_native_core_receipts TO service_role;
CREATE OR REPLACE FUNCTION public.coser_register_native_event(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old public.coser_receipt%rowtype; claim public.coser_native_core_receipts%rowtype;
 result jsonb; r uuid; ent public.coser_entry%rowtype; mem public.members%rowtype;
 native_id text; s_event text; item_count integer:=0; fee integer; v_label text;
 mapping jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6'
 OR p_m IS NULL OR length(p_m) NOT BETWEEN 1 AND 160 OR p_req IS NULL OR p_h IS NULL OR p_h !~ '^[0-9a-f]{64}$'
 OR jsonb_typeof(p_entries) IS DISTINCT FROM 'object' OR p_entries='{}'::jsonb OR (p_entries?'solo' AND p_entries?'duo')
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_entries) k WHERE k NOT IN ('solo','duo','talent','debut','photographer'))
 THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 -- Match the installed priced receive lock order: native settings SHARE before event config UPDATE.
 -- Replays may read a prior committed mapping after intake closes; nested receive alone gates NEW rows.
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 SELECT * INTO claim FROM public.coser_native_core_receipts
 WHERE (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req);
 SELECT * INTO old FROM public.coser_receipt
 WHERE (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req) FOR UPDATE;
 IF claim.receipt_id IS NOT NULL THEN
   IF old.id IS DISTINCT FROM claim.receipt_id OR old.hmac IS DISTINCT FROM p_h OR claim.request_hash IS DISTINCT FROM p_h
   THEN RETURN jsonb_build_object('ok',false,'code','retry_mismatch'); END IF;
   r:=claim.receipt_id;
 ELSIF old.id IS NOT NULL THEN
   -- Never materialize, charge, or change a historical independent receipt via new submission replay.
   RETURN jsonb_build_object('ok',false,'code','legacy_receipt');
 ELSE
   -- The same verified receipt owner may not keep two active contest divisions; terminal history is retained.
   IF (p_entries?'solo' OR p_entries?'duo') AND EXISTS(SELECT 1 FROM public.coser_entry e
      WHERE (e.tenant_id,e.session_id,e.member_id)=(p_t,p_s,p_m) AND e.status IN ('pending','supplement','accepted')
      AND ((p_entries?'solo' AND e.kind='duo') OR (p_entries?'duo' AND e.kind='solo'))) THEN
      RETURN jsonb_build_object('ok',false,'code','contest-division-conflict'); END IF;
   SELECT * INTO STRICT mem FROM public.members WHERE (tenant_id,member_id)=(p_t,p_m) FOR SHARE;
   IF nullif(trim(mem.email),'') IS NULL OR nullif(trim(mem.phone),'') IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','member-record-unverified'); END IF;
   SELECT event_id INTO STRICT s_event FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
   -- This existing RPC validates references, consent version, scope/capacity, and freezes authoritative contest fees.
   -- All work stays in this same transaction. Any later native insert failure rolls back receipt+entries.
   PERFORM set_config('bl.coser_core_intake',jsonb_build_array(p_t,p_s,p_m,p_req,p_h)::text,true);
   result:=public.coser_priced_receive(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
   IF result->>'replayed'='true' THEN RAISE EXCEPTION 'unexpected legacy receipt replay'; END IF;
   r:=(result->>'receipt')::uuid;
   FOR ent IN SELECT * FROM public.coser_entry WHERE
     (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,r,p_m) ORDER BY kind FOR UPDATE LOOP
     IF NOT (p_entries?ent.kind) OR ent.status<>'pending' OR ent.contest_native_reg_id IS NOT NULL THEN
       RAISE EXCEPTION 'native receipt entry mismatch'; END IF;
     IF ent.kind IN ('solo','duo') THEN
       IF ent.contest_fee_twd IS NULL OR ent.contest_fee_revision IS NULL THEN RAISE EXCEPTION 'frozen contest fee missing'; END IF;
       fee:=ent.contest_fee_twd;
     ELSE fee:=0; END IF;
     v_label:=CASE ent.kind WHEN 'solo' THEN '幻日祭 Coser 全國大賽｜單人組'
       WHEN 'duo' THEN '幻日祭 Coser 全國大賽｜雙人組'
       WHEN 'talent' THEN '幻日祭 Coser 達人秀'
       WHEN 'debut' THEN '幻日祭 Coser 亮相秀'
       ELSE '幻日祭官方攝影師' END;
     native_id:='REG-COSER-'||replace(r::text,'-','')||'-'||ent.kind;
     INSERT INTO public.registrations
       (id,tenant_id,session_id,event_id,email,phone,member_id,name,brand_name,amount,total_amount,paid_amount,
        deposit,stall_count,review_status,payment_status,seat_choice_intent,seat_choice_status,created_at,coser_native_core_receipt_id,coser_native_core_kind)
     VALUES(native_id,p_t,p_s,s_event,mem.email,mem.phone,mem.email,coalesce(nullif(trim(mem.name),''),ent.safe_summary),
       v_label,fee,fee,0,0,0,'待審核',CASE WHEN fee>0 THEN '未繳費' ELSE '免費' END,'none','none',clock_timestamp(),r,ent.kind);
     UPDATE public.coser_entry SET contest_native_reg_id=native_id
       WHERE (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,r,ent.kind);
     item_count:=item_count+1;
   END LOOP;
   IF item_count<>(SELECT count(*) FROM jsonb_object_keys(p_entries)) THEN RAISE EXCEPTION 'incomplete native receipt'; END IF;
   INSERT INTO public.coser_native_core_receipts(tenant_id,session_id,member_id,request_id,request_hash,receipt_id)
   VALUES(p_t,p_s,p_m,p_req,p_h,r);
 END IF;
 -- Replays verify each mapping and never create new charges or rewrite native data.
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'registrationId',n.id) ORDER BY e.kind),'[]'::jsonb)
 INTO mapping FROM public.coser_entry e
 JOIN public.registrations n ON (n.tenant_id,n.session_id,n.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 WHERE (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(p_t,p_s,r,p_m)
 AND n.id='REG-COSER-'||replace(r::text,'-','')||'-'||e.kind
 AND (n.coser_native_core_receipt_id,n.coser_native_core_kind)=(e.receipt_id,e.kind)
 AND p_entries?e.kind
 AND n.total_amount=CASE WHEN e.kind IN ('solo','duo') THEN e.contest_fee_twd ELSE 0 END;
 IF jsonb_array_length(mapping)<>(SELECT count(*) FROM jsonb_object_keys(p_entries)) THEN RAISE EXCEPTION 'native mapping incomplete'; END IF;
 RETURN jsonb_build_object('ok',true,'receipt',r,'registrations',mapping,'contestTotal',(SELECT coalesce(sum(contest_fee_twd),0) FROM public.coser_entry WHERE (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,r,p_m) AND kind IN ('solo','duo')),'replayed',claim.receipt_id IS NOT NULL);
EXCEPTION WHEN no_data_found THEN RETURN jsonb_build_object('ok',false,'code','native-core-incomplete');
END $$;
REVOKE ALL ON FUNCTION public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid) TO service_role;


-- review.sql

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


-- payment.sql

CREATE OR REPLACE FUNCTION public.coser_native_report_transfer(
 p_t text,p_s text,p_r uuid,p_k text,p_m text,p_req uuid,p_last5 text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; e public.coser_entry%rowtype; reg public.registrations%rowtype; payment_stamp timestamptz; card text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.coser_native_core_receipts WHERE
   (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,p_r,p_m)) THEN RETURN jsonb_build_object('ok',false,'code','legacy_receipt'); END IF;
 PERFORM set_config('bl.coser_core_payment',jsonb_build_array(p_t,p_s,'REG-COSER-'||replace(p_r::text,'-','')||'-'||p_k,'report')::text,true);
 result:=public.coser_report_native_transfer(p_t,p_s,p_r,p_k,p_m,p_req,p_last5);
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
 SELECT * INTO STRICT e FROM public.coser_entry WHERE
   (tenant_id,session_id,receipt_id,kind,member_id)=(p_t,p_s,p_r,p_k,p_m);
 SELECT * INTO STRICT reg FROM public.registrations WHERE (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id);
 SELECT created_at INTO STRICT payment_stamp FROM public.payments WHERE
 (tenant_id,session_id,registration_id,id)=(p_t,p_s,reg.id,'PAY-COSER-'||replace(p_r::text,'-','')||'-'||p_k);
 IF reg.payment_status<>'付款待確認' OR reg.total_amount IS DISTINCT FROM e.contest_fee_twd OR reg.payment_last5 IS DISTINCT FROM p_last5
 THEN RAISE EXCEPTION 'payment card native mismatch'; END IF;
 card:=concat_ws(E'\n','2027 幻日祭 Coser 全國大賽',
   CASE p_k WHEN 'solo' THEN '單人組' ELSE '雙人組' END,
   '報名編號：'||reg.id,'付款金額：NT$'||e.contest_fee_twd::text||'（匯款）','帳號末五碼：'||p_last5,
   '付款回報已送出，待主辦核對');
 UPDATE public.registrations SET payment_line_card_text=card,payment_report_amount=e.contest_fee_twd,
   payment_reported_at=coalesce(payment_reported_at,payment_stamp)
 WHERE (tenant_id,session_id,id)=(p_t,p_s,reg.id);
 RETURN result||jsonb_build_object('paymentLineCardText',card);
END $$;
CREATE OR REPLACE FUNCTION public.coser_native_read_charge(p_t text,p_s text,p_r uuid,p_k text,p_m text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; card text;
BEGIN
 result:=public.coser_read_native_charge(p_t,p_s,p_r,p_k,p_m);
 IF result IS NULL OR result->>'reportStatus' IS DISTINCT FROM 'pending' THEN RETURN result; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.coser_native_core_receipts WHERE (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,p_r,p_m)) THEN RETURN result; END IF;
 SELECT r.payment_line_card_text INTO card FROM public.coser_entry e JOIN public.registrations r
 ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,p_r,p_k,p_m)
 AND r.id=result->>'id';
 RETURN CASE WHEN nullif(card,'') IS NOT NULL THEN result||jsonb_build_object('paymentLineCardText',card) ELSE result END;
END $$;
REVOKE ALL ON FUNCTION public.coser_native_report_transfer(text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.coser_native_read_charge(text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_report_transfer(text,text,uuid,text,text,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.coser_native_read_charge(text,text,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.coser_native_confirm_transfer(p_t text,p_s text,p_reg text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.coser_entry%rowtype; result jsonb; notice uuid;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR nullif(trim(p_actor),'') IS NULL
 THEN RETURN jsonb_build_object('ok',false,'code','scope'); END IF;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,contest_native_reg_id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.coser_native_core_receipts WHERE
 (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,e.receipt_id,e.member_id))
 THEN RETURN jsonb_build_object('ok',false,'code','legacy_receipt'); END IF;
 PERFORM set_config('bl.coser_core_payment',jsonb_build_array(p_t,p_s,p_reg,'confirm')::text,true);
 result:=public.coser_confirm_native_transfer(p_t,p_s,p_reg);
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'replayed'='true' THEN RETURN result; END IF;
 INSERT INTO public.coser_native_review_outbox(tenant_id,session_id,receipt_id,kind,registration_id,actor_id,decision)
 VALUES(p_t,p_s,e.receipt_id,e.kind,p_reg,p_actor,'paid') RETURNING id INTO notice;
 RETURN result||jsonb_build_object('notificationId',notice,'receipt',e.receipt_id,'kind',e.kind);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_confirm_transfer(text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_confirm_transfer(text,text,text,text) TO service_role;


-- checkin.sql

CREATE FUNCTION public.coser_native_mirror_checkin() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.coser_native_core_receipts
 WHERE (tenant_id,session_id,receipt_id,member_id)=(NEW.tenant_id,NEW.session_id,NEW.receipt_id,NEW.member_id)) THEN RETURN NEW; END IF;
 IF NEW.contest_native_reg_id IS NULL OR (NEW.checked_in_at IS NOT NULL AND NEW.status<>'accepted') THEN
    RAISE EXCEPTION 'canonical attendance inconsistent'; END IF;
 PERFORM set_config('bl.coser_core_attendance',jsonb_build_array(NEW.tenant_id,NEW.session_id,NEW.contest_native_reg_id,NEW.checked_in_at)::text,true);
 UPDATE public.registrations
 SET checkin_status=CASE WHEN NEW.checked_in_at IS NULL THEN '未報到' ELSE '已報到' END,checkin_at=NEW.checked_in_at
 WHERE (tenant_id,session_id,id)=(NEW.tenant_id,NEW.session_id,NEW.contest_native_reg_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'canonical attendance registration missing'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_native_mirror_checkin AFTER UPDATE OF checked_in_at ON public.coser_entry
 FOR EACH ROW WHEN(OLD.checked_in_at IS DISTINCT FROM NEW.checked_in_at)
 EXECUTE FUNCTION public.coser_native_mirror_checkin();
REVOKE ALL ON FUNCTION public.coser_native_mirror_checkin() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.coser_native_photographer_checkin(p_t text,p_s text,p_r uuid,p_checked boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_r IS NULL OR p_checked IS NULL
 THEN RETURN jsonb_build_object('ok',false,'code','scope'); END IF;
 UPDATE public.coser_entry e SET checked_in_at=CASE WHEN p_checked THEN clock_timestamp() ELSE NULL END
 WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.status)=(p_t,p_s,p_r,'photographer','accepted')
 AND EXISTS (SELECT 1 FROM public.coser_native_core_receipts c
 WHERE (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id));
 RETURN jsonb_build_object('ok',FOUND);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_photographer_checkin(text,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_photographer_checkin(text,text,uuid,boolean) TO service_role;


-- roster.sql

CREATE OR REPLACE FUNCTION public.coser_native_staff_roster(p_t text,p_s text,p_onsite boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; item jsonb; mapped text; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' THEN RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_staff_roster(p_t,p_s,p_onsite);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind')
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   output:=output||jsonb_build_array(CASE WHEN mapped IS NULL THEN item ELSE item||jsonb_build_object('registrationId',mapped) END);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
CREATE OR REPLACE FUNCTION public.coser_native_read_mine(t text,s text,m text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p_t ALIAS FOR $1; p_s ALIAS FOR $2; p_m ALIAS FOR $3; result jsonb; item jsonb; mapped text; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR nullif(trim(p_m),'') IS NULL THEN
 RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_read_mine(p_t,p_s,p_m);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind',p_m)
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   output:=output||jsonb_build_array(CASE WHEN mapped IS NULL THEN item ELSE item||jsonb_build_object('registrationId',mapped) END);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_staff_roster(text,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.coser_native_read_mine(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_staff_roster(text,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.coser_native_read_mine(text,text,text) TO service_role;


-- guards.sql

CREATE FUNCTION public.coser_core_intake_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.tenant_id='tuibile' AND NEW.session_id='SES_46f5567c897d42a181d6' AND
 current_setting('bl.coser_core_intake',true) IS DISTINCT FROM jsonb_build_array(NEW.tenant_id,NEW.session_id,NEW.member_id,NEW.request_id,NEW.hmac)::text THEN
    RAISE EXCEPTION 'independent Coser intake disabled' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_core_intake_guard BEFORE INSERT ON public.coser_receipt FOR EACH ROW EXECUTE FUNCTION public.coser_core_intake_guard();

CREATE FUNCTION public.coser_core_entry_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mapped boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.coser_native_core_receipts c
 WHERE (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(OLD.tenant_id,OLD.session_id,OLD.receipt_id,OLD.member_id)) INTO mapped;
 IF NOT mapped THEN
  IF OLD.tenant_id='tuibile' AND OLD.session_id='SES_46f5567c897d42a181d6' THEN
   IF TG_OP='DELETE' THEN RAISE EXCEPTION 'legacy Coser history retained' USING ERRCODE='23514'; END IF;
   IF (NEW.status,NEW.checked_in_at,NEW.contest_transfer_request) IS DISTINCT FROM (OLD.status,OLD.checked_in_at,OLD.contest_transfer_request)
     THEN RAISE EXCEPTION 'legacy Coser history read-only' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'canonical Coser history retained' USING ERRCODE='23514'; END IF;
 IF (NEW.tenant_id,NEW.session_id,NEW.receipt_id,NEW.kind,NEW.member_id,NEW.contest_native_reg_id,NEW.contest_fee_twd,NEW.contest_fee_revision)
 IS DISTINCT FROM (OLD.tenant_id,OLD.session_id,OLD.receipt_id,OLD.kind,OLD.member_id,OLD.contest_native_reg_id,OLD.contest_fee_twd,OLD.contest_fee_revision)
 THEN RAISE EXCEPTION 'canonical Coser link and fee immutable' USING ERRCODE='23514'; END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND
 current_setting('bl.coser_core_review',true) IS DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.receipt_id,OLD.kind,OLD.status,NEW.status)::text
 THEN RAISE EXCEPTION 'use canonical Coser review' USING ERRCODE='23514'; END IF;
 IF NEW.contest_transfer_request IS DISTINCT FROM OLD.contest_transfer_request AND
 current_setting('bl.coser_core_payment',true) IS DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.contest_native_reg_id,'report')::text
 THEN RAISE EXCEPTION 'use canonical Coser payment report' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_core_entry_guard BEFORE UPDATE OR DELETE ON public.coser_entry FOR EACH ROW EXECUTE FUNCTION public.coser_core_entry_guard();

CREATE FUNCTION public.coser_core_registration_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.coser_entry%rowtype; mapped boolean; oldstate text; newstate text; review_ok boolean; report_ok boolean; confirm_ok boolean;
BEGIN
 IF OLD.coser_native_core_receipt_id IS NULL THEN
   IF TG_OP='UPDATE' AND NEW.coser_native_core_receipt_id IS NOT NULL THEN RAISE EXCEPTION 'canonical mapping is insertion-only' USING ERRCODE='23514'; END IF;
   IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,contest_native_reg_id)=(OLD.tenant_id,OLD.session_id,OLD.id);
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 SELECT EXISTS(SELECT 1 FROM public.coser_native_core_receipts c
 WHERE (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)) INTO mapped;
 IF NOT mapped THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'canonical Coser history retained' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.session_id,NEW.email,NEW.member_id,NEW.amount,NEW.total_amount,NEW.deposit,NEW.stall_count,NEW.transfer_status,NEW.refund_amount,NEW.deposit_refunded,NEW.payment_group_id,NEW.bundle_group_id,NEW.seat_choice_intent,NEW.seat_choice_status,NEW.equipment_json,NEW.coser_native_core_receipt_id,NEW.coser_native_core_kind)
 IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.session_id,OLD.email,OLD.member_id,OLD.amount,OLD.total_amount,OLD.deposit,OLD.stall_count,OLD.transfer_status,OLD.refund_amount,OLD.deposit_refunded,OLD.payment_group_id,OLD.bundle_group_id,OLD.seat_choice_intent,OLD.seat_choice_status,OLD.equipment_json,OLD.coser_native_core_receipt_id,OLD.coser_native_core_kind)
 THEN RAISE EXCEPTION 'canonical Coser identity and fee immutable' USING ERRCODE='23514'; END IF;
 oldstate:=CASE OLD.review_status WHEN '待審核' THEN 'pending' WHEN '待補件' THEN 'supplement' WHEN '已錄取' THEN 'accepted' WHEN '不錄取' THEN 'rejected' WHEN '已取消' THEN 'cancelled' END;
 newstate:=CASE NEW.review_status WHEN '待審核' THEN 'pending' WHEN '待補件' THEN 'supplement' WHEN '已錄取' THEN 'accepted' WHEN '不錄取' THEN 'rejected' WHEN '已取消' THEN 'cancelled' END;
 review_ok:=oldstate IS NOT NULL AND newstate IS NOT NULL AND current_setting('bl.coser_core_review',true)
 IS NOT DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,e.receipt_id,e.kind,oldstate,newstate)::text;
 report_ok:=current_setting('bl.coser_core_payment',true) IS NOT DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.id,'report')::text;
 confirm_ok:=current_setting('bl.coser_core_payment',true) IS NOT DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.id,'confirm')::text;
 IF NEW.review_status IS DISTINCT FROM OLD.review_status AND NOT review_ok THEN
   RAISE EXCEPTION 'use canonical Coser review' USING ERRCODE='23514'; END IF;
 IF (NEW.payment_status,NEW.paid_amount,NEW.payment_method,NEW.payment_last5,NEW.payment_profile_id,NEW.payment_profile_snapshot,NEW.payment_report_amount,NEW.payment_reported_at,NEW.payment_line_card_text,NEW.paid_at,NEW.payment_snapshot_created_at,NEW.payment_methods_allowed)
 IS DISTINCT FROM (OLD.payment_status,OLD.paid_amount,OLD.payment_method,OLD.payment_last5,OLD.payment_profile_id,OLD.payment_profile_snapshot,OLD.payment_report_amount,OLD.payment_reported_at,OLD.payment_line_card_text,OLD.paid_at,OLD.payment_snapshot_created_at,OLD.payment_methods_allowed)
 THEN
   IF review_ok AND NEW.paid_amount=OLD.paid_amount THEN NULL;
   ELSIF report_ok AND OLD.payment_status IN ('未繳費','付款待確認') AND NEW.payment_status='付款待確認' AND NEW.paid_amount=OLD.paid_amount THEN NULL;
   ELSIF confirm_ok AND OLD.payment_status='付款待確認' AND NEW.payment_status='已繳費' AND NEW.paid_amount=NEW.total_amount THEN NULL;
   ELSE RAISE EXCEPTION 'use canonical Coser payment flow' USING ERRCODE='23514'; END IF;
 END IF;
 IF (NEW.checkin_status,NEW.checkin_at) IS DISTINCT FROM (OLD.checkin_status,OLD.checkin_at) AND
 current_setting('bl.coser_core_attendance',true) IS DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.id,NEW.checkin_at)::text
 THEN RAISE EXCEPTION 'use protected Coser attendance' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_core_registration_guard BEFORE UPDATE OR DELETE ON public.registrations FOR EACH ROW EXECUTE FUNCTION public.coser_core_registration_guard();

CREATE FUNCTION public.coser_core_payment_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target_reg text; tenant text; session text; mapped boolean; allowed text; operation text; target_native public.registrations%rowtype;
BEGIN
 IF TG_OP<>'DELETE' THEN
  IF coalesce(NEW.registration_id,'') LIKE 'REG-COSER-%' OR coalesce(NEW.reg_id,'') LIKE 'REG-COSER-%' THEN
   SELECT * INTO target_native FROM public.registrations r WHERE r.id IN (NEW.registration_id,NEW.reg_id) AND r.coser_native_core_receipt_id IS NOT NULL LIMIT 1;
   IF FOUND AND (NEW.tenant_id IS DISTINCT FROM target_native.tenant_id OR NEW.session_id IS DISTINCT FROM target_native.session_id OR NEW.registration_id IS DISTINCT FROM target_native.id OR NEW.reg_id IS DISTINCT FROM target_native.id)
   THEN RAISE EXCEPTION 'canonical payment aliases and scope must match' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.tenant_id='tuibile' AND NEW.session_id='SES_46f5567c897d42a181d6' AND target_native.id IS NULL AND TG_OP='INSERT'
  THEN RAISE EXCEPTION 'dedicated Coser session requires mapped native payment' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.tenant_id,NEW.session_id,NEW.registration_id,NEW.reg_id) IS DISTINCT FROM (OLD.tenant_id,OLD.session_id,OLD.registration_id,OLD.reg_id)
 AND NEW.tenant_id='tuibile' AND NEW.session_id='SES_46f5567c897d42a181d6'
 AND (coalesce(NEW.registration_id,'') LIKE 'REG-COSER-%' OR coalesce(NEW.reg_id,'') LIKE 'REG-COSER-%')
 AND EXISTS(SELECT 1 FROM public.registrations r WHERE (r.tenant_id,r.session_id)=(NEW.tenant_id,NEW.session_id)
 AND r.id IN (NEW.registration_id,NEW.reg_id) AND r.coser_native_core_receipt_id IS NOT NULL)
 THEN RAISE EXCEPTION 'cannot move payment onto canonical Coser record' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN target_reg:=coalesce(NEW.registration_id,NEW.reg_id);tenant:=NEW.tenant_id;session:=NEW.session_id;
 ELSE target_reg:=coalesce(OLD.registration_id,OLD.reg_id);tenant:=OLD.tenant_id;session:=OLD.session_id; END IF;
 IF tenant IS DISTINCT FROM 'tuibile' OR session IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR coalesce(target_reg,'') NOT LIKE 'REG-COSER-%'
 THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 SELECT EXISTS(SELECT 1 FROM public.registrations r WHERE (r.tenant_id,r.session_id,r.id)=(tenant,session,target_reg)
 AND r.coser_native_core_receipt_id IS NOT NULL) INTO mapped;
 IF NOT mapped THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'canonical Coser payment retained' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  allowed:=jsonb_build_array(tenant,session,target_reg,'report')::text;
  IF current_setting('bl.coser_core_payment',true) IS DISTINCT FROM allowed THEN RAISE EXCEPTION 'use canonical payment report' USING ERRCODE='23514'; END IF;
 ELSE
  IF (NEW.id,NEW.tenant_id,NEW.session_id,NEW.registration_id,NEW.reg_id,NEW.email,NEW.amount,NEW.method,NEW.trade_no,NEW.payment_profile_id,NEW.payment_profile_snapshot)
  IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.session_id,OLD.registration_id,OLD.reg_id,OLD.email,OLD.amount,OLD.method,OLD.trade_no,OLD.payment_profile_id,OLD.payment_profile_snapshot)
  THEN RAISE EXCEPTION 'canonical payment identity immutable' USING ERRCODE='23514'; END IF;
  IF (NEW.status,NEW.paid_at) IS DISTINCT FROM (OLD.status,OLD.paid_at) THEN
    allowed:=jsonb_build_array(tenant,session,target_reg,'confirm')::text;
    IF current_setting('bl.coser_core_payment',true) IS DISTINCT FROM allowed OR OLD.status<>'待確認' OR NEW.status<>'已確認'
    THEN RAISE EXCEPTION 'use canonical settlement' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_core_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.coser_core_payment_guard();
REVOKE ALL ON FUNCTION public.coser_core_intake_guard(),public.coser_core_entry_guard(),public.coser_core_registration_guard(),public.coser_core_payment_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.coser_core_receipt_delete_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.tenant_id='tuibile' AND OLD.session_id='SES_46f5567c897d42a181d6' THEN
   RAISE EXCEPTION 'Coser receipt history retained' USING ERRCODE='23514';
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER coser_core_receipt_delete_guard BEFORE DELETE ON public.coser_receipt FOR EACH ROW EXECUTE FUNCTION public.coser_core_receipt_delete_guard();
REVOKE ALL ON FUNCTION public.coser_core_receipt_delete_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.coser_core_registration_insert_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.coser_receipt%rowtype;
BEGIN
 IF NEW.coser_native_core_receipt_id IS NULL THEN
   IF NEW.tenant_id='tuibile' AND NEW.session_id='SES_46f5567c897d42a181d6' THEN RAISE EXCEPTION 'dedicated Coser session requires canonical receipt intake' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 SELECT * INTO r FROM public.coser_receipt WHERE (tenant_id,session_id,id)=(NEW.tenant_id,NEW.session_id,NEW.coser_native_core_receipt_id);
 IF NOT FOUND OR current_setting('bl.coser_core_intake',true) IS DISTINCT FROM jsonb_build_array(r.tenant_id,r.session_id,r.member_id,r.request_id,r.hmac)::text
 THEN RAISE EXCEPTION 'canonical native registration requires exact intake transaction' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER coser_core_registration_insert_guard BEFORE INSERT ON public.registrations FOR EACH ROW EXECUTE FUNCTION public.coser_core_registration_insert_guard();
REVOKE ALL ON FUNCTION public.coser_core_registration_insert_guard() FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
