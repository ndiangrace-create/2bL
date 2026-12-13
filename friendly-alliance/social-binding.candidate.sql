-- Candidate only; apply after existing scheduler and social-source-rpc.
begin;
alter table public.social_campaigns add column friendly_store_id uuid references friendly_alliance.stores(id) on delete restrict;
create function friendly_alliance.guard_social_campaign_binding()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='UPDATE' then
  if new.friendly_store_id is distinct from old.friendly_store_id or
     (old.friendly_store_id is not null and new.tenant_id is distinct from old.tenant_id)
  then raise exception 'immutable_alliance_binding'; end if;
 end if;
 if new.friendly_store_id is not null and (new.tenant_id is distinct from 'tuibile' or not exists(
  select 1 from friendly_alliance.stores s where s.id=new.friendly_store_id and s.tenant_id=new.tenant_id))
 then raise exception 'invalid_alliance_binding'; end if;
 return new;
end; $$;
create trigger guard_social_campaign_binding before insert or update of friendly_store_id,tenant_id
 on public.social_campaigns for each row execute function friendly_alliance.guard_social_campaign_binding();
create function friendly_alliance.guard_social_post_binding()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if (new.campaign_id is distinct from old.campaign_id or new.tenant_id is distinct from old.tenant_id)
 and exists(select 1 from public.social_campaigns c where c.id in(old.campaign_id,new.campaign_id) and c.friendly_store_id is not null)
 then raise exception 'immutable_alliance_post_binding'; end if;
 return new;
end; $$;
create trigger guard_social_post_binding before update of campaign_id,tenant_id on public.social_posts
 for each row execute function friendly_alliance.guard_social_post_binding();
create table friendly_alliance.social_approvals (
 post_id text not null references public.social_posts(id) on delete restrict,
 post_revision integer not null check(post_revision>0),
 store_id uuid not null references friendly_alliance.stores(id) on delete restrict,
 store_revision integer not null check(store_revision>0),
 approval jsonb not null,
 reviewed_payload jsonb not null,
 reviewed_at timestamptz not null default clock_timestamp(),
 primary key(post_id,post_revision)
);
alter table friendly_alliance.social_approvals enable row level security;
revoke all on friendly_alliance.social_approvals from public,anon,authenticated,service_role;
-- Trusted owner-authorized Worker constructs p_reviewed with approvedPayload
-- and p_approval with makeApproval. Never pass client-provided hashes or actor.
-- Single-post first release. Existing batch scheduler stays unchanged.
create function public.friendly_schedule_reviewed_post(
 p_campaign text,p_item jsonb,p_expected_revision integer,p_store_revision integer,
 p_reviewed jsonb,p_approval jsonb,p_actor_email text
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare c public.social_campaigns%rowtype; p public.social_posts%rowtype;
 s friendly_alliance.stores%rowtype; result jsonb; actual jsonb;
begin
 if jsonb_typeof(p_item) is distinct from 'object' or jsonb_typeof(p_reviewed) is distinct from 'object'
 or jsonb_typeof(p_approval) is distinct from 'object' or coalesce(trim(p_actor_email),'')=''
 or coalesce(p_expected_revision,0)<1 or coalesce(p_store_revision,0)<1
 then raise exception 'invalid_review'; end if;
 select * into c from public.social_campaigns where id=p_campaign and tenant_id='tuibile' and archived_at is null for update;
 if not found or c.friendly_store_id is null then raise exception 'alliance_campaign_required'; end if;
 select * into p from public.social_posts where id=p_item->>'id' and campaign_id=c.id and tenant_id=c.tenant_id for update;
 if not found or p.revision is distinct from p_expected_revision or p.status not in ('draft','scheduled','cancelled')
 or exists(select 1 from public.social_publish_attempts a where a.post_id=p.id)
 then raise exception 'stale_or_attempted_post'; end if;
 select * into s from friendly_alliance.stores where id=c.friendly_store_id and tenant_id=c.tenant_id for update;
 if not found or s.status<>'active' or not s.public_consent or s.review_revision is distinct from p_store_revision
 then raise exception 'stale_store_review'; end if;
 if p_approval->>'version' is distinct from '2' or p_approval->>'tenant_id' is distinct from c.tenant_id
 or p_approval->>'campaign_id' is distinct from c.id or p_approval->>'post_id' is distinct from p.id
 or p_approval->>'store_id' is distinct from s.id::text
 or coalesce(trim(p_approval->>'reviewer_id'),'')='' or coalesce(trim(p_approval->>'event_key'),'')=''
 or coalesce(p_approval->>'source_hash','') !~ '^[0-9a-f]{64}$'
 or coalesce(p_approval->>'payload_hash','') !~ '^[0-9a-f]{64}$'
 then raise exception 'invalid_approval'; end if;
 result:=public.schedule_social_campaign(c.tenant_id,c.id,jsonb_build_array(p_item),p_actor_email);
 if result->'ok' is distinct from 'true'::jsonb then raise exception 'schedule_rejected'; end if;
 select * into p from public.social_posts where id=p.id;
 if not found or p.status<>'scheduled' or p.revision is distinct from p_expected_revision+1
 then raise exception 'schedule_not_persisted'; end if;
 actual:=jsonb_build_object(
 'version',1,'tenant_id',p.tenant_id,'post_id',p.id,'campaign_id',p.campaign_id,
 'scheduled_at',to_char(p.scheduled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'platforms',(select jsonb_agg(v order by v collate "C") from jsonb_array_elements_text(p.platforms) a(v)),
 'targets',jsonb_build_object('facebook',coalesce(p.destinations->>'facebookPageId',''),'instagram',coalesce(p.destinations->>'instagramId',''),'threads',coalesce(p.destinations->>'threadsId','')),
 'texts',jsonb_build_object('facebook',p.facebook_text,'instagram',p.instagram_text,'threads',p.threads_text),
 'hashtags',p.hashtags,'facebook_partner_ids',p.facebook_partner_ids,'instagram_partner_ids',p.instagram_partner_ids,
 'image_url',coalesce(p.image_url,''),'image_storage_path',coalesce(p.image_storage_path,''));
 if actual is distinct from p_reviewed then raise exception 'reviewed_payload_mismatch'; end if;
 insert into friendly_alliance.social_approvals(post_id,post_revision,store_id,store_revision,approval,reviewed_payload)
 values(p.id,p.revision,s.id,s.review_revision,p_approval,p_reviewed);
 return jsonb_build_object('ok',true,'revision',p.revision);
end; $$;
revoke all on function public.friendly_schedule_reviewed_post(text,jsonb,integer,integer,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.friendly_schedule_reviewed_post(text,jsonb,integer,integer,jsonb,jsonb,text) to service_role;
-- An absent approval never converts an alliance campaign to legacy.
create function public.friendly_social_binding(p_tenant text,p_campaign text,p_post text)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select case when c.friendly_store_id is null then jsonb_build_object('kind','legacy')
 else jsonb_build_object('kind','alliance','row',public.friendly_social_source(c.friendly_store_id),
 'approval',a.approval) end
 from public.social_campaigns c join public.social_posts p on p.campaign_id=c.id and p.tenant_id=c.tenant_id
 left join friendly_alliance.stores s on s.id=c.friendly_store_id and s.tenant_id=c.tenant_id
 left join friendly_alliance.social_approvals a on a.post_id=p.id and a.post_revision=p.revision
 and a.store_id=s.id and a.store_revision=s.review_revision
 where p_tenant='tuibile' and c.tenant_id=p_tenant and c.id=p_campaign and p.id=p_post and c.archived_at is null;
$$;
revoke all on function public.friendly_social_binding(text,text,text) from public,anon,authenticated;
grant execute on function public.friendly_social_binding(text,text,text) to service_role;
-- Deferred check permits the atomic reviewed RPC to persist approval after the
-- existing scheduler writes the post, but blocks legacy scheduling of bound posts.
-- Compare the final row at commit, not an intermediate transition in the transaction.
create function friendly_alliance.guard_reviewed_schedule()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare p public.social_posts%rowtype; store uuid; approved jsonb; actual jsonb;
begin
 select * into p from public.social_posts where id=new.id;
 if not found or p.status<>'scheduled' then return null; end if;
 select c.friendly_store_id into store from public.social_campaigns c
 where c.id=p.campaign_id and c.tenant_id=p.tenant_id and c.archived_at is null;
 if store is null then
  -- An archived or mismatched bound campaign must not become legacy.
  if exists(select 1 from public.social_campaigns c where c.id=p.campaign_id and c.friendly_store_id is not null)
  then raise exception 'alliance_review_required'; end if;
  return null;
 end if;
 select a.reviewed_payload into approved
 from friendly_alliance.social_approvals a join friendly_alliance.stores s on s.id=a.store_id
 where a.post_id=p.id and a.post_revision=p.revision and a.store_id=store
 and s.tenant_id=p.tenant_id and s.status='active' and s.public_consent
 and s.review_revision=a.store_revision;
 if approved is null then raise exception 'alliance_review_required'; end if;
 actual:=jsonb_build_object(
 'version',1,'tenant_id',p.tenant_id,'post_id',p.id,'campaign_id',p.campaign_id,
 'scheduled_at',to_char(p.scheduled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'platforms',(select jsonb_agg(v order by v collate "C") from jsonb_array_elements_text(p.platforms) a(v)),
 'targets',jsonb_build_object('facebook',coalesce(p.destinations->>'facebookPageId',''),'instagram',coalesce(p.destinations->>'instagramId',''),'threads',coalesce(p.destinations->>'threadsId','')),
 'texts',jsonb_build_object('facebook',p.facebook_text,'instagram',p.instagram_text,'threads',p.threads_text),
 'hashtags',p.hashtags,'facebook_partner_ids',p.facebook_partner_ids,'instagram_partner_ids',p.instagram_partner_ids,
 'image_url',coalesce(p.image_url,''),'image_storage_path',coalesce(p.image_storage_path,''));
 if actual is distinct from approved then raise exception 'alliance_review_required'; end if;
 return null;
end; $$;
revoke all on function friendly_alliance.guard_reviewed_schedule() from public,anon,authenticated,service_role;
create constraint trigger guard_reviewed_schedule
 after insert or update on public.social_posts deferrable initially deferred
 for each row execute function friendly_alliance.guard_reviewed_schedule();
commit;
