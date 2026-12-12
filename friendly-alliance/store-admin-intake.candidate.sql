-- Install after the review candidate; trusted Worker only.
begin;
create function public.friendly_add_store_rows(p_tenant text,p_actor uuid,p_source text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  row_data jsonb;
  row_result jsonb;
  results jsonb := '[]'::jsonb;
  row_no integer := 0;
  key uuid;
begin
  if p_tenant is distinct from 'tuibile' or p_actor is null or p_source is null or p_source not in ('manual','import')
     or jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>320000 then
    raise exception using errcode='22023',message='invalid store batch';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 100
     or (p_source='manual' and jsonb_array_length(p_rows)<>1) then
    raise exception using errcode='22023',message='invalid store batch count';
  end if;
  -- All owner batches acquire one lock to avoid inversions between overlapping
  -- lists. The existing per-store lock handles races with public submissions.
  perform pg_advisory_xact_lock(hashtextextended('friendly-alliance-owner-batch:'||p_tenant,0));
  for row_data in select value from jsonb_array_elements(p_rows) loop
    row_no:=row_no+1;
    begin
      if jsonb_typeof(row_data) is distinct from 'object'
         or (row_data-array['request_id','shop']) <> '{}'::jsonb
         or coalesce(row_data->>'request_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        raise exception using errcode='22023',message='invalid row';
      end if;
      key:=(row_data->>'request_id')::uuid;
      row_result:=friendly_alliance.submit_store_application(p_tenant,key,row_data->'shop',p_source,p_actor);
      results:=results||jsonb_build_array(jsonb_build_object('row',row_no,'outcome',row_result->>'outcome'));
    exception
      when invalid_parameter_value then
        results:=results||jsonb_build_array(jsonb_build_object('row',row_no,'outcome','invalid'));
    end;
  end loop;
  return jsonb_build_object('rows',results);
end;
$$;
revoke all on function public.friendly_add_store_rows(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_add_store_rows(text,uuid,text,jsonb) to service_role;
commit;
