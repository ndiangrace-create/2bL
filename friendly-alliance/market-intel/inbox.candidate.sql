-- Candidate only: separate external market inbox, no booking/payment tables touched.
begin;
create table friendly_alliance.market_event_inbox (
 id uuid primary key default gen_random_uuid(),
 tenant_id text not null check(tenant_id='tuibile'),
 event_key text not null check(length(event_key) between 1 and 1000),
 record jsonb not null check(jsonb_typeof(record)='object' and record->>'status'='pending'),
 issues jsonb not null check(jsonb_typeof(issues)='array'),
 thread_month text not null check(thread_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 submitted_by uuid not null,
 created_at timestamptz not null default now(),
 unique(tenant_id,event_key)
);
alter table friendly_alliance.market_event_inbox enable row level security;
revoke all on table friendly_alliance.market_event_inbox from public,anon,authenticated,service_role;

-- The Worker authenticates the owner and reruns previewBatch before calling.
-- Entire batch is atomic. Duplicate submissions NEVER replace a previous row.
create function public.friendly_market_stage(p_tenant text,p_actor uuid,p_month text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item jsonb; rec jsonb; k text; saved uuid; results jsonb:='[]'::jsonb;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null
    or p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    or jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>600000 then
   raise exception using errcode='22023',message='invalid market batch';
 end if;
 if jsonb_array_length(p_rows) not between 1 and 100 then
   raise exception using errcode='22023',message='invalid market count';
 end if;
 for item in select value from jsonb_array_elements(p_rows) loop
   rec:=item->'record'; k:=item->>'key';
   if jsonb_typeof(item) is distinct from 'object'
     or jsonb_typeof(rec) is distinct from 'object'
     or jsonb_typeof(item->'issues') is distinct from 'array'
     or k is null or length(k) not between 1 and 1000
     or rec->>'tenant_id' is distinct from 'tuibile'
     or rec->>'origin' is distinct from 'external_facebook'
     or rec->>'status' is distinct from 'pending'
     or (rec - array['tenant_id','origin','name','organizer','city','address','start_date','end_date','deadline','application_url','categories','fee','source_url','source_kind','evidence','status']) <> '{}'::jsonb
     or coalesce(rec->>'name','')='' or coalesce(rec->>'organizer','')=''
     or coalesce(rec->>'address','')='' or coalesce(rec->>'evidence','')=''
     or coalesce(rec->>'source_url','')='' or coalesce(rec->>'application_url','')=''
     or coalesce(rec->>'start_date','')='' or coalesce(rec->>'end_date','')='' then
     raise exception using errcode='22023',message='invalid market row';
   end if;
   saved:=null;
   insert into friendly_alliance.market_event_inbox(tenant_id,event_key,record,issues,thread_month,submitted_by)
   values(p_tenant,k,rec,item->'issues',p_month,p_actor)
   on conflict(tenant_id,event_key) do nothing returning id into saved;
   if saved is null then
     select id into saved from friendly_alliance.market_event_inbox where tenant_id=p_tenant and event_key=k;
     results:=results||jsonb_build_array(jsonb_build_object('id',saved,'outcome','duplicate'));
   else
     results:=results||jsonb_build_array(jsonb_build_object('id',saved,'outcome','staged'));
   end if;
 end loop;
 return results;
end;
$$;
revoke all on function public.friendly_market_stage(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_market_stage(text,uuid,text,jsonb) to service_role;
commit;
