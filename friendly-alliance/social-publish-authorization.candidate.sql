-- Candidate only: apply AFTER social-binding and social-daily-quota.
-- Atomic persisted-review check + shared daily reservation. The trusted Worker
-- must also verify the live source hash and pass the exact snapshot it will send.
-- This is authorization at reservation time, not a distributed Meta transaction.
begin;
create function public.authorize_social_publish(
 p_tenant text,p_campaign text,p_post text,p_platform text,p_attempt text,
 p_count integer,p_payload jsonb,p_target text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare c public.social_campaigns%rowtype; p public.social_posts%rowtype;
 s friendly_alliance.stores%rowtype; approved jsonb; actual jsonb;
begin
 if p_tenant is distinct from 'tuibile' or p_platform is null
 or p_platform not in ('facebook','instagram','threads') then return false; end if;
 -- Same lock order as the reviewed scheduling RPC.
 select * into c from public.social_campaigns where id=p_campaign and tenant_id=p_tenant for update;
 if not found or c.archived_at is not null then return false; end if;
 select * into p from public.social_posts where id=p_post and campaign_id=c.id and tenant_id=c.tenant_id for update;
 if not found or p.status<>'publishing' or not (p.platforms ? p_platform) then return false; end if;
 if c.friendly_store_id is not null then
  select * into s from friendly_alliance.stores where id=c.friendly_store_id and tenant_id=c.tenant_id for update;
  if not found or s.status<>'active' or s.public_consent is not true then return false; end if;
  select a.reviewed_payload into approved from friendly_alliance.social_approvals a
  where a.post_id=p.id and a.post_revision=p.revision and a.store_id=s.id and a.store_revision=s.review_revision;
  if approved is null then return false; end if;
  actual:=jsonb_build_object(
   'version',1,'tenant_id',p.tenant_id,'post_id',p.id,'campaign_id',p.campaign_id,
   'scheduled_at',to_char(p.scheduled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'platforms',(select jsonb_agg(v order by v collate "C") from jsonb_array_elements_text(p.platforms) a(v)),
   'targets',jsonb_build_object('facebook',coalesce(p.destinations->>'facebookPageId',''),'instagram',coalesce(p.destinations->>'instagramId',''),'threads',coalesce(p.destinations->>'threadsId','')),
   'texts',jsonb_build_object('facebook',p.facebook_text,'instagram',p.instagram_text,'threads',p.threads_text),
   'hashtags',p.hashtags,'facebook_partner_ids',p.facebook_partner_ids,'instagram_partner_ids',p.instagram_partner_ids,
   'image_url',coalesce(p.image_url,''),'image_storage_path',coalesce(p.image_storage_path,''));
  if actual is distinct from approved or actual is distinct from p_payload
  or coalesce(p_target,'')='' or p_target is distinct from actual->'targets'->>p_platform then return false; end if;
 end if;
 return public.reserve_social_daily_slot(p_tenant,p_platform,p_attempt,p_count,p_post);
end; $$;
revoke all on function public.authorize_social_publish(text,text,text,text,text,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.authorize_social_publish(text,text,text,text,text,integer,jsonb,text) to service_role;
-- Prevent the ordinary Worker role from bypassing review through the lower-level quota RPC.
revoke execute on function public.reserve_social_daily_slot(text,text,text,integer,text) from service_role;
commit;
