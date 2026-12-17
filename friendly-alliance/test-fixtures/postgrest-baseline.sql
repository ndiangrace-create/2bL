-- Disposable PostgreSQL CI only. Never run against a deployed database.
create role anon nologin;
create role authenticated nologin;
-- Match the server-only Supabase role; never grant BYPASSRLS to browser roles.
create role service_role nologin bypassrls;
create role authenticator noinherit login password 'isolated-test-only';
grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;
create table public.tenants(id text primary key);
insert into public.tenants values ('tuibile');
-- Minimal session columns used by the candidate sidecar; not a production schema dump.
create table public.sessions(id text primary key,tenant_id text,name text,organizer text,venue text,region text,status text,force_cancel boolean,dates_json text,private_note text);
alter table public.sessions add column description text, add column cover_url text;
create table public.short_links(tenant_id text not null,code text not null,session_id text not null,clicks integer not null default 0,primary key(tenant_id,code));
grant select on public.sessions,public.short_links to service_role;
create table public.staff(id text primary key, tenant_id text, email text, role text, normalized_role text, scope_type text, is_active boolean);
insert into public.staff values ('12345678-1234-4234-8234-123456789abc','tuibile','owner@example.invalid','organizer_owner','organizer_owner','all',true);
grant select on public.staff to service_role;
create table public.audit_logs(id text primary key,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);

-- Minimal live platform authorization table for the isolated reconciliation test.
create table public.platform_staff(id text primary key,email text not null,name text,is_active boolean,last_login_at timestamptz);
insert into public.platform_staff values ('87654321-4321-4321-8321-abcdef012345','platform@example.invalid','Fixture platform administrator',true,null);
grant select on public.platform_staff to service_role;
