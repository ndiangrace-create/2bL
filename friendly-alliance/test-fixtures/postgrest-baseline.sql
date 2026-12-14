-- Disposable PostgreSQL CI only. Never run against a deployed database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role authenticator noinherit login password 'isolated-test-only';
grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;
create table public.tenants(id text primary key);
insert into public.tenants values ('tuibile');
create table public.sessions(id text primary key);
create table public.staff(id text primary key, tenant_id text, email text, role text, normalized_role text, scope_type text, is_active boolean);
insert into public.staff values ('12345678-1234-4234-8234-123456789abc','tuibile','owner@example.invalid','organizer_owner','organizer_owner','all',true);
grant select on public.staff to service_role;
create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
