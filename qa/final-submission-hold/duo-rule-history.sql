-- Inactive schema-only addition. No contract or registration changes.
BEGIN;
CREATE TABLE bl_agreement_private.coser_rule_revision_history(
 tenant text NOT NULL CHECK(tenant='tuibile'),
 session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 kind text NOT NULL CHECK(kind IN ('solo','duo','talent','debut','photographer')),
 rule_version text NOT NULL,
 rule_text text NOT NULL CHECK(length(rule_text)>0),
 rule_sha256 text NOT NULL CHECK(rule_sha256 ~ '^[a-f0-9]{64}$'),
 contract_version text NOT NULL,
 contract_sha256 text NOT NULL CHECK(contract_sha256 ~ '^[a-f0-9]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,session_id,kind,rule_version)
);
ALTER TABLE bl_agreement_private.coser_rule_revision_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.coser_rule_revision_history FROM public,anon,authenticated,service_role;
CREATE FUNCTION bl_agreement_private.immutable_coser_rule_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN RAISE EXCEPTION 'Published Coser rule revisions are immutable' USING errcode='55000';END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.immutable_coser_rule_history() FROM public,anon,authenticated,service_role;
CREATE TRIGGER immutable_coser_rule_history BEFORE UPDATE OR DELETE ON bl_agreement_private.coser_rule_revision_history FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.immutable_coser_rule_history();
COMMIT;
