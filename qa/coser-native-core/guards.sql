-- Cutover-only guards. Install after the prospective RPCs, while intake remains closed.
BEGIN;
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
