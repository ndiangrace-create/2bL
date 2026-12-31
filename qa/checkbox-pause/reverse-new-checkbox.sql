-- Only use with coordinated compatible Worker traffic. Preserve all checkbox evidence; never delete or reclassify.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $rollback$
DECLARE r bl_agreement_private.final_submission_readiness%ROWTYPE;n int;
BEGIN
 SELECT * INTO STRICT r FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' FOR UPDATE;
 IF NOT r.new_checkbox_enabled OR r.existing_checkbox_enabled THEN RAISE EXCEPTION 'Pause reversal requires exact readiness';END IF;
 UPDATE bl_agreement_private.final_submission_readiness SET new_checkbox_enabled=false WHERE tenant='tuibile' AND new_checkbox_enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR NOT EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness x WHERE tenant='tuibile' AND (to_jsonb(x)-'new_checkbox_enabled')=(to_jsonb(r)-'new_checkbox_enabled') AND NOT x.new_checkbox_enabled) THEN RAISE EXCEPTION 'Readiness reversal mismatch';END IF;
END $rollback$;
COMMIT;
