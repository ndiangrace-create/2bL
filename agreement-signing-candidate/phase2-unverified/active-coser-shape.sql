-- Synthetic additional columns required by metadata-verified active Coser core/pricing/roster functions.
alter table public.coser_event_config add column contest_pricing_live boolean not null default false,
 add column contest_solo_fee integer,add column contest_duo_fee integer,add column settings_revision uuid;
alter table public.coser_event_option add column available_dates jsonb default '[]';
alter table public.coser_entry add column contest_fee_twd integer,add column contest_fee_revision uuid;
alter table public.coser_wire_staged_show add column solo_private_profile jsonb,add column payload jsonb default '{}',add column expires timestamptz default now()+interval '1 day';
create function public.coser_photo_link_valid(text) returns boolean language sql as $$select coalesce($1 like 'https://fixture.invalid/%',false)$$;
