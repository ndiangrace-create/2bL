-- Candidate migration: review tenant/auth integration before applying. No existing tables modified.
create schema if not exists friendly_alliance;
revoke all on schema friendly_alliance from public, anon, authenticated;
create table friendly_alliance.stores (
 id uuid primary key default gen_random_uuid(),
 tenant_id text not null check(length(trim(tenant_id))>0),
 source text not null check(source in ('manual','import','application')),
 name text not null check(length(trim(name))>0),
 city text not null, address text not null,
 latitude double precision check(latitude between -90 and 90),
 longitude double precision check(longitude between -180 and 180),
 hours text, store_type text, description text, website text,
 product_categories text[] not null default '{}',
 slug text not null,
 unique(tenant_id,slug),
 status text not null default 'pending' check(status in ('pending','discussing','active','paused')),
 public_consent boolean not null default false,
 created_at timestamptz not null default now(),
 check(status <> 'active' or (public_consent and latitude is not null and longitude is not null))
);
create table friendly_alliance.contacts (
 store_id uuid primary key references friendly_alliance.stores(id) on delete cascade,
 owner_name text, phone text, email text, line_id text, internal_notes text
);
create table friendly_alliance.offers (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id) on delete cascade,
 kind text not null check(kind in ('consignment','rental','residency','popup','workshop','cross_promotion')),
 application_url text check(application_url ~ '^https://[^[:space:]]+$'),
 application_verified_url text,
 application_verified_at timestamptz,
 public_terms text, private_terms text, benefit text,
 benefit_start date, benefit_end date, once_per_brand boolean not null default false,
 unique(store_id,kind),
 check((application_verified_url is null) = (application_verified_at is null)),
 check(application_verified_url is null or (application_url is not null and application_verified_url=application_url)),
 check(benefit_end is null or benefit_start is null or benefit_end >= benefit_start)
);
-- An edited URL always requires a separate new verification. Switching back
-- to a previously accepted URL must not revive the old approval.
create function friendly_alliance.clear_changed_application_verification()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.application_url is distinct from old.application_url then
    new.application_verified_url := null;
    new.application_verified_at := null;
  end if;
  return new;
end;
$$;
create trigger clear_changed_application_verification
before update of application_url on friendly_alliance.offers
for each row execute function friendly_alliance.clear_changed_application_verification();
create table friendly_alliance.photos (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id) on delete cascade,
 object_path text not null, public_consent boolean not null default false, sort_order integer not null default 0
);
create table friendly_alliance.review_log (
 id bigint generated always as identity primary key,
 store_id uuid not null references friendly_alliance.stores(id),
 actor_id uuid not null, previous_status text, next_status text not null, note text,
 created_at timestamptz not null default now()
);
create table friendly_alliance.social_outbox (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id),
 channel text not null, event_key text not null, draft text,
 state text not null default 'draft' check(state in ('draft','approved','published','cancelled')),
 published_url text, created_at timestamptz not null default now(),
 unique(store_id,channel,event_key)
);
create index friendly_stores_city_status on friendly_alliance.stores(tenant_id,status,city);
alter table friendly_alliance.stores enable row level security;
alter table friendly_alliance.contacts enable row level security;
alter table friendly_alliance.offers enable row level security;
alter table friendly_alliance.photos enable row level security;
alter table friendly_alliance.review_log enable row level security;
alter table friendly_alliance.social_outbox enable row level security;
-- No public grants or policies. Worker must authenticate tenant and project explicit public fields.
-- Approval transaction, URL verification, storage policies and API integration remain to be implemented.
