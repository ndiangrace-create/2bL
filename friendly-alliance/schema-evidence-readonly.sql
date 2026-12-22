-- 2BL shared-alliance compatibility evidence ONLY. No business rows or credentials.
-- Run only by an authorized operator of the intended project. Not a migration.
begin transaction read only;
set local statement_timeout = '10s';
set local lock_timeout = '2s';
set local search_path = pg_catalog;
with targets(schema_name, table_name) as (
 values
 ('public','tenants'),('public','sessions'),('public','short_links'),
 ('public','staff'),('public','platform_staff'),('public','audit_logs'),
 ('public','social_partners'),('public','social_campaigns'),('public','social_posts'),
 ('public','social_meta_connections'),('public','social_publish_attempts'),
 ('public','social_campaign_references'),('storage','buckets'),('storage','objects'),
 ('friendly_alliance','stores'),('friendly_alliance','contacts'),('friendly_alliance','offers'),
 ('friendly_alliance','photos'),('friendly_alliance','review_log'),('friendly_alliance','social_outbox'),
 ('friendly_alliance','intake_receipts'),('friendly_alliance','application_photo_receipts'),
 ('friendly_alliance','market_event_inbox'),('friendly_alliance','market_review_log'),
 ('friendly_alliance','own_session_locations'),('friendly_alliance','own_session_location_log'),
 ('friendly_alliance','photo_upload_attempts'),('friendly_alliance','retired_offers'),
 ('friendly_alliance','social_approvals'),('friendly_alliance','social_daily_reservations'),
 ('friendly_alliance','social_legacy_exposure')
), relations as (
 select t.*, c.oid, c.relkind, c.relrowsecurity, c.relforcerowsecurity
 from targets t left join pg_namespace n on n.nspname=t.schema_name
 left join pg_class c on c.relnamespace=n.oid and c.relname=t.table_name
), roles as (
 select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role')
), functions as (
 select p.oid,p.proname,p.proargnames,p.proargtypes,p.prorettype,p.prosecdef,p.proretset
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and p.proname in (
 'authorize_social_publish','reserve_social_daily_slot','schedule_social_campaign',
 'friendly_add_store_rows','friendly_begin_photo_upload','friendly_correct_store_consignment',
 'friendly_correct_store_contact','friendly_correct_store_offer','friendly_correct_store_profile',
 'friendly_create_social_draft','friendly_inspect_photo_upload','friendly_map_page',
 'friendly_mark_photo_upload_removed','friendly_market_inbox','friendly_market_public',
 'friendly_market_review','friendly_market_stage','friendly_own_location_page',
 'friendly_own_location_read','friendly_own_location_review','friendly_pending_photo_upload_page',
 'friendly_photo_upload_attempts','friendly_photo_upload_overview','friendly_prepare_photo_upload_cleanup',
 'friendly_public_photo','friendly_purge_application_photo','friendly_read_application_photo',
 'friendly_register_private_photo','friendly_remove_store_offer','friendly_review_photo_consent',
 'friendly_review_store','friendly_schedule_reviewed_post','friendly_social_binding',
 'friendly_social_source','friendly_store_admin_read','friendly_submit_store_application',
 'friendly_submit_store_application_photo')
)
select jsonb_build_object(
 'format','2bl-shared-schema-evidence-v1',
 'read_only',current_setting('transaction_read_only')='on',
 'server_version_num',current_setting('server_version_num'),
 'roles',coalesce((select jsonb_agg(rolname order by rolname) from roles),'[]'::jsonb),
 'relations',(select jsonb_agg(jsonb_build_object(
  'schema',r.schema_name,'table',r.table_name,'exists',r.oid is not null,
  'kind',r.relkind,'rls',r.relrowsecurity,'force_rls',r.relforcerowsecurity,
  'columns',coalesce((select jsonb_agg(jsonb_build_object(
    'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,
    'has_default',a.atthasdef,'identity',a.attidentity,'generated',a.attgenerated
  ) order by a.attnum) from pg_attribute a
  where a.attrelid=r.oid and a.attnum>0 and not a.attisdropped),'[]'::jsonb),
  'grants',case when r.relkind in ('r','p','v','m','f') then coalesce((
   select jsonb_object_agg(rolname,jsonb_build_object(
    'select',has_table_privilege(roles.oid,r.oid,'SELECT'),
    'insert',has_table_privilege(roles.oid,r.oid,'INSERT'),
    'update',has_table_privilege(roles.oid,r.oid,'UPDATE'),
    'delete',has_table_privilege(roles.oid,r.oid,'DELETE')
   )) from roles),'{}'::jsonb) else '{}'::jsonb end
 ) order by r.schema_name,r.table_name) from relations r),
 'functions',coalesce((select jsonb_agg(jsonb_build_object(
   'name',f.proname,'argument_names',f.proargnames,'argument_types',oidvectortypes(f.proargtypes),
   'return_type',format_type(f.prorettype,null),'returns_set',f.proretset,'security_definer',f.prosecdef,
   'execute',coalesce((select jsonb_object_agg(rolname,has_function_privilege(roles.oid,f.oid,'EXECUTE')) from roles),'{}'::jsonb)
 ) order by f.proname,oidvectortypes(f.proargtypes)) from functions f),'[]'::jsonb)
) as schema_evidence;
rollback;
