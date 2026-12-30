-- Thin native payment adapter. Existing report/confirm SQL remains authoritative. No retrocharges.
BEGIN;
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
COMMIT;
