-- Apply only in an isolated candidate database, after store-review.candidate.sql.
-- Reuse the same public projection, including verified external application URLs.
begin;
create function public.friendly_social_source(p_store uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select (payload || jsonb_build_object('review_revision',s.review_revision))
  from friendly_alliance.stores s
  cross join lateral jsonb_array_elements(public.friendly_map_page('','','','',s.slug,null,2)) as m(payload)
  where s.id=p_store and s.tenant_id='tuibile' and s.status='active'
    and s.public_consent and s.review_revision>0 and payload->>'id'=s.id::text;
$$;
revoke all on function public.friendly_social_source(uuid) from public,anon,authenticated;
grant execute on function public.friendly_social_source(uuid) to service_role;
commit;
