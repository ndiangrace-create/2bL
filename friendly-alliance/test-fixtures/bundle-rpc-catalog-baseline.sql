-- Synthetic values only, isolated CI database. Column types/defaults from catalog;
-- not a complete production schema, triggers, grants, or RLS dump.
create table public.sessions(id text primary key,tenant_id text,event_id text,status text default '報名中',force_cancel boolean default false, current_count integer default 0,max_stalls integer default 0,limit_count integer default 0,dates_json jsonb default '[]'::jsonb,updated_at timestamptz,registration_schedule_json jsonb);
create table public.session_bundles(id text primary key,tenant_id text,session_ids text,active boolean);
create table public.registrations(id text primary key,
tenant_id text not null,
session_id text,
event_id text,
email text not null,
name text,
phone text,
brand_name text,
brand_intro text,
sell_category text,
sell_items text,
sell_link text,
photo_url text,
fb_url text,
ig_url text,
equipment_json jsonb not null default '{}'::jsonb,
custom_fields_json jsonb not null default '{}'::jsonb,
participants_json jsonb not null default '{}'::jsonb,
selected_dates_json jsonb not null default '[]'::jsonb,
addon_qty_json jsonb not null default '{}'::jsonb,
addon_amount numeric not null default 0,
stall_count integer not null default 1,
stall_number text,
deposit numeric not null default 0,
review_status text not null default '待審核'::text,
payment_status text not null default '未繳費'::text,
amount numeric not null default 0,
total_amount numeric not null default 0,
checkin_status text default '未報到'::text,
clear_status text default '未清場'::text,
deposit_refunded text default '未退押金'::text,
tax_id text,
invoice_title text,
invoice_email text,
invoice_status text,
invoice_type text,
invoice_carrier text,
reminder_sent boolean not null default false,
transfer_status text default ''::text,
created_at timestamp with time zone not null default now(),
updated_at timestamp with time zone not null default now(),
agreement_accepted boolean not null default false,
agreement_viewed boolean not null default false,
seat_choice_intent text default 'auto'::text,
seat_choice_status text default 'pending'::text,
bundle_id text default ''::text,
bundle_group_id text default ''::text,
paid_amount numeric not null default 0,
payment_terms_snapshot jsonb not null default '{}'::jsonb);
insert into public.sessions(id,tenant_id,max_stalls) values ('A','fixture',2),('B','fixture',2),('C','other',2);
insert into public.session_bundles values ('PAIR','fixture','A,B',true);

-- Minimal synthetic finance tables follow the reviewed Worker insert contract.
-- They do not assert the production catalog, constraints or invoice provider schema.
create table public.registration_items(
 tenant_id text not null,id text primary key,registration_id text not null references public.registrations(id),
 item_type text not null,item_name text not null,quantity integer not null,unit_price numeric not null,
 amount numeric not null,note text not null,unique(tenant_id,registration_id,item_type)
);
create table public.invoices(
 tenant_id text not null,id text primary key,registration_id text not null references public.registrations(id),
 invoice_type text,invoice_title text,tax_id text,email text,carrier text,amount numeric not null,status text not null,
 created_at timestamptz not null,updated_at timestamptz not null,unique(tenant_id,registration_id)
);
-- Deliberate second-leg insertion failure after first-leg items/invoice and
-- second-leg prior items have been attempted. Disposable test database only.
create function public.p0_fixture_finance_fault() returns trigger language plpgsql as $$
begin
 if new.item_type='addon' and exists(select 1 from public.registrations
   where id=new.registration_id and tenant_id='httpfixture' and session_id='ROUTE_D'
   and email='finance-fault@example.invalid') then
   raise exception 'synthetic second-leg finance write failure';
 end if;
 return new;
end $$;
create trigger p0_fixture_finance_fault before insert on public.registration_items
 for each row execute function public.p0_fixture_finance_fault();
