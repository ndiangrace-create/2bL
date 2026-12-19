-- Disposable stand-in for the native finance columns used by the published Worker.
-- Does not establish that the formal project has compatible constraints.
alter table public.sessions add column payment_profile_id text,add column event_id text;
alter table public.registrations add column id text primary key,add column event_id text,add column email text,
 add column phone text,add column member_id text,add column name text,add column brand_name text,
 add column amount integer,add column total_amount integer,add column paid_amount integer,add column deposit integer,
 add column stall_count integer,add column review_status text,add column payment_status text,add column payment_profile_id text,
 add column payment_profile_snapshot jsonb,add column seat_choice_intent text,add column seat_choice_status text,
 add column created_at timestamptz,add column payment_method text,add column payment_last5 text,add column paid_at timestamptz;
create table public.members(tenant_id text,member_id text,email text,phone text,name text,primary key(tenant_id,member_id));
create table public.payment_profiles(id text primary key,tenant_id text not null,allowed_methods jsonb,is_enabled boolean,is_default boolean);
create table public.payments(id text primary key,tenant_id text,session_id text,reg_id text references public.registrations(id),registration_id text,
 email text,amount integer,method text,trade_no text,status text,payment_profile_id text,
 payment_profile_snapshot jsonb,created_at timestamptz,paid_at timestamptz);
