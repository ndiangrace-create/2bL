-- Minimal prior organizer UI column required by the public photographer patch.
-- Lifecycle under test starts from the original 2BL functions, not this fixture setup.
alter table public.coser_event_option add column if not exists display_name text;
