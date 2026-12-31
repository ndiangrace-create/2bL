-- Prospective checkbox only; no old group conversion. Use only after compatible Worker inactive staging.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $activate$
DECLARE r bl_agreement_private.final_submission_readiness%ROWTYPE; n int;
BEGIN
 SELECT * INTO STRICT r FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' FOR UPDATE;
 IF NOT(r.enabled AND r.native_enabled AND r.bundle_enabled AND r.duo_rep_enabled AND r.cancel_enabled) OR r.new_checkbox_enabled OR r.existing_checkbox_enabled THEN RAISE EXCEPTION 'Pause activation readiness changed';END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.native_checkbox_receipts)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.coser_checkbox_receipts)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.existing_checkbox_consents) THEN RAISE EXCEPTION 'Unexpected prior checkbox evidence';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') AND accepting FOR UPDATE) OR NOT EXISTS(SELECT 1 FROM public.sessions WHERE (tenant_id,id)=('tuibile','SES_46f5567c897d42a181d6') AND agreement_version='261231-1' AND encode(sha256(convert_to(agreement_content,'UTF8')),'hex')='5cd6704e9e1b7257c1b1212372a99b145b9eea0fb3f2edaabfeb845b4a6c1372' FOR SHARE)
 OR NOT EXISTS(SELECT 1 FROM public.tenant_agreement_templates WHERE tenant_id='tuibile' AND slot_no=1 AND version='261212' AND encode(sha256(convert_to(content,'UTF8')),'hex')='59348cbef2c9636284567f63b9c59e3de548f77c7f86dcea4ec531679c5f04f0' FOR SHARE) THEN RAISE EXCEPTION 'Current registration contract or intake changed';END IF;
 UPDATE bl_agreement_private.final_submission_readiness SET new_checkbox_enabled=true WHERE tenant='tuibile' AND NOT new_checkbox_enabled AND NOT existing_checkbox_enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR NOT EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness x WHERE tenant='tuibile' AND (to_jsonb(x)-'new_checkbox_enabled')=(to_jsonb(r)-'new_checkbox_enabled') AND x.new_checkbox_enabled) THEN RAISE EXCEPTION 'Readiness compare and set failed';END IF;
END $activate$;
COMMIT;
