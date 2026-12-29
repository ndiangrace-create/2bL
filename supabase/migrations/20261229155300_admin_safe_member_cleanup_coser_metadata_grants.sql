begin;
-- Tenant and member identifiers only; no photos, notes, or other columns.
grant select (tenant_id, member_id) on public.coser_native_photo, public.coser_receipt to service_role;
-- PostgreSQL 17 requires a lock-capable privilege for the deletion guard;
-- MAINTAIN does not grant INSERT, UPDATE, DELETE, or TRUNCATE.
grant maintain on public.coser_native_photo, public.coser_receipt to service_role;
commit;
