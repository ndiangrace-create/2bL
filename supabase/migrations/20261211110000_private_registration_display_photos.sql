-- Deploy only after reviewing the isolated test build. Never make this bucket public.
-- No anon/authenticated policies: uploads and signed viewing are mediated by the Worker.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('registration-display-photos','registration-display-photos',false,2097152,array['image/jpeg'])
on conflict (id) do nothing;
