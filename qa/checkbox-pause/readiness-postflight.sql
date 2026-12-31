-- Read-only metadata aggregate, before or after migration. Query all new flags only after additive migration.
SELECT jsonb_build_object(
 'role',current_user,
 'readiness',(SELECT to_jsonb(x) FROM bl_agreement_private.final_submission_readiness x WHERE tenant='tuibile'),
 'checkbox_ready',public.bl_agreement_candidate_checkbox_pause_readiness('tuibile'),
 'bundle_ready',public.bl_agreement_candidate_bundle_checkbox_readiness('tuibile'),
 'held_pending',(SELECT count(*) FROM bl_agreement_private.submission_groups WHERE tenant='tuibile' AND finalized_at IS NULL AND cancelled_at IS NULL),
 'old_scope_count',(SELECT count(*) FROM bl_agreement_private.signing_scopes WHERE tenant='tuibile'),
 'old_proof_count',(SELECT count(*) FROM bl_agreement_private.signed_proofs p JOIN bl_agreement_private.signing_scopes s ON s.id=p.scope_id WHERE s.tenant='tuibile'),
 'new_native_receipts',(SELECT count(*) FROM bl_agreement_private.native_checkbox_receipts WHERE tenant='tuibile'),
 'new_coser_receipts',(SELECT count(*) FROM bl_agreement_private.coser_checkbox_receipts WHERE tenant='tuibile'),
 'new_existing_consents',(SELECT count(*) FROM bl_agreement_private.existing_checkbox_consents c JOIN bl_agreement_private.signing_scopes s ON s.id=c.scope_id WHERE s.tenant='tuibile'),
 'intake',(SELECT accepting FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')),
 'contract_version',(SELECT agreement_version FROM public.sessions WHERE (tenant_id,id)=('tuibile','SES_46f5567c897d42a181d6')),
 'contract_sha',(SELECT encode(sha256(convert_to(agreement_content,'UTF8')),'hex') FROM public.sessions WHERE (tenant_id,id)=('tuibile','SES_46f5567c897d42a181d6')),
 'slot1_sha',(SELECT encode(sha256(convert_to(content,'UTF8')),'hex') FROM public.tenant_agreement_templates WHERE tenant_id='tuibile' AND slot_no=1),
 'rls_private',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bl_agreement_private' AND c.relname IN ('native_checkbox_receipts','native_checkbox_consents','coser_checkbox_receipts','coser_checkbox_consents','existing_checkbox_consents') AND c.relrowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE'))
) AS checkbox_pause_postflight;
