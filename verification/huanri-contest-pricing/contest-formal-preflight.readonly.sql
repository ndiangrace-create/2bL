-- Metadata and anonymous aggregates only. No payments, messages or data writes.
select jsonb_build_object(
 'original_worker_scope','2BL / tuibile',
 'event_exists',exists(select 1 from public.sessions where id='SES_46f5567c897d42a181d6' and tenant_id='tuibile' and type in ('體驗活動','活動報名')),
 'existing_receipts',(select count(*) from public.coser_receipt where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6'),
 'payment_rows',(select count(*) from public.registrations where tenant_id='tuibile' and session_id='SES_46f5567c897d42a181d6'),
 'types_needed_to_alter',(select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where pronamespace='public'::regnamespace
  and proname in ('coser_receive','coser_review_open_photo','coser_organizer_settings_save','coser_wire_staff_roster','coser_wire_team_once_submit'))
);
