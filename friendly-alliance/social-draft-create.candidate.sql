-- Candidate only: create one immutable-source draft per store review revision.
-- Trusted Worker must regenerate the draft from public facts and authorize the actor.
-- No scheduling, remote publication, AI calls or connection credentials.
begin;
create function public.friendly_create_social_draft(
 p_store uuid,p_revision integer,p_public jsonb,p_title text,p_body text,p_cover text,p_actor uuid,p_actor_email text
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s friendly_alliance.stores%rowtype; c public.social_campaigns%rowtype;
 p public.social_posts%rowtype; cid text; pid text; snapshot jsonb; current_public jsonb;
begin
 if p_store is null or coalesce(p_revision,0)<1 or p_actor is null
 or coalesce(length(trim(p_actor_email)),0) not between 1 and 254
 or coalesce(length(trim(p_title)),0) not between 1 and 200
 or coalesce(length(trim(p_body)),0) not between 1 and 5000
 or (p_cover is not null and p_cover !~ '^https://2bl-v7[.]ndiangrace[.]workers[.]dev/friendly-alliance/photo/[0-9a-f-]{36}$')
 or jsonb_typeof(p_public) is distinct from 'object'
 then raise exception 'invalid_draft' using errcode='22023'; end if;
 select * into s from friendly_alliance.stores where id=p_store and tenant_id='tuibile' for update;
 if not found or s.status<>'active' or not s.public_consent or s.review_revision is distinct from p_revision
 then return jsonb_build_object('outcome','stale'); end if;
 current_public:=public.friendly_social_source(s.id);
 if current_public is null or current_public is distinct from p_public
 or jsonb_array_length(coalesce(current_public->'offers','[]'::jsonb))=0
 then return jsonb_build_object('outcome','stale'); end if;
 -- Locking the store serializes repeat clicks for this source revision.
 cid:='FAS_'||replace(s.id::text,'-','')||'_'||p_revision::text;
 pid:=cid||'_1';
 -- Never persist the raw public RPC (contains private object keys).
 snapshot:=jsonb_build_object('kind','friendly_store','store_revision',p_revision,'event_key','first_activation');
 select * into c from public.social_campaigns where id=cid for update;
 if found then
  select * into p from public.social_posts where id=pid and tenant_id='tuibile' and campaign_id=cid;
  if not found or c.tenant_id is distinct from 'tuibile' or c.friendly_store_id is distinct from s.id
   or c.archived_at is not null or c.source_snapshot is distinct from snapshot
   or c.title is distinct from p_title or c.description is distinct from p_body
   or p.facebook_text is distinct from p_body or p.instagram_text is distinct from p_body
   or p.threads_text is distinct from p_body or p.image_url is distinct from p_cover
  then return jsonb_build_object('outcome','conflict'); end if;
  return jsonb_build_object('outcome','existing','campaignId',cid,'postId',pid,'postStatus',p.status);
 end if;
 insert into public.social_campaigns(id,tenant_id,source_type,title,location,description,organizer,source_snapshot,
 requested_mode,requested_count,status,created_by,friendly_store_id)
 values(cid,'tuibile','manual',p_title,s.city,p_body,'兔彼樂共創活動有限公司',snapshot,'5',1,'draft',p_actor_email,s.id);
 insert into public.social_posts(id,tenant_id,campaign_id,sequence_no,angle,facebook_text,instagram_text,threads_text,
 image_prompt,image_url,platforms,hashtags,status)
 values(pid,'tuibile',cid,1,'友善店家介紹',p_body,p_body,p_body,'',p_cover,'[]'::jsonb,'[]'::jsonb,'draft');
 insert into public.audit_logs(id,tenant_id,actor_email,actor_role,action,target_table,target_id,before_json,after_json,meta_json,created_at)
 values('AUD_'||replace(gen_random_uuid()::text,'-',''),'tuibile',p_actor_email,'admin','friendly_create_social_draft',
 'social_campaigns',cid,'{}'::jsonb,jsonb_build_object('status','draft'),jsonb_build_object('actor_id',p_actor,'store_id',s.id,'store_revision',p_revision),now());
 return jsonb_build_object('outcome','created','campaignId',cid,'postId',pid,'postStatus','draft');
end; $$;
revoke all on function public.friendly_create_social_draft(uuid,integer,jsonb,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.friendly_create_social_draft(uuid,integer,jsonb,text,text,text,uuid,text) to service_role;
commit;
