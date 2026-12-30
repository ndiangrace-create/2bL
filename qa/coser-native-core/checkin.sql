-- Prospective canonical attendance synchronization only; no historical rows rewritten.
BEGIN;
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
COMMIT;
