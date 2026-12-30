-- Additive prospective Coser availability. No historical backfill or fee changes.
BEGIN;
DO $closed$ BEGIN
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Coser configuration missing'; END IF;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') AND NOT accepting FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Coser intake must remain closed'; END IF;
END $closed$;
CREATE TABLE public.coser_native_availability(
 tenant_id text NOT NULL CHECK(tenant_id='tuibile'),session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 registration_id text PRIMARY KEY REFERENCES public.registrations(id) CHECK(registration_id ~ '^REG-COSER-[0-9a-f]{32}-(solo|duo|talent|debut|photographer)$'),
 availability text[] NOT NULL CHECK(cardinality(availability) BETWEEN 1 AND 31),
 assigned_date text CHECK(assigned_date IS NULL OR (registration_id NOT LIKE '%-photographer' AND assigned_date=ANY(availability))),
 assigned_actor text,assigned_at timestamptz,
 CHECK((assigned_actor IS NULL)=(assigned_at IS NULL))
);
ALTER TABLE public.coser_native_availability ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_availability FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.coser_native_availability TO service_role;
CREATE FUNCTION public.coser_native_parse_dates(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $f$
BEGIN
 IF jsonb_typeof(p)='string' THEN p:=(p#>>'{}')::jsonb; END IF;
 IF jsonb_typeof(p)='array' THEN RETURN p; END IF;
 RETURN '[]'::jsonb;
EXCEPTION WHEN invalid_text_representation THEN RETURN '[]'::jsonb;
END $f$;
REVOKE ALL ON FUNCTION public.coser_native_parse_dates(jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_allowed_dates(t text,s text,k text)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT coalesce(array_agg(DISTINCT x.day_text ORDER BY x.day_text),'{}'::text[])
 FROM public.sessions se JOIN public.coser_event_option o ON o.tenant_id=se.tenant_id AND o.session_id=se.id
 CROSS JOIN LATERAL jsonb_array_elements(public.coser_native_parse_dates(se.dates_json::jsonb)) d
 CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(d)='object' THEN coalesce(d->>'date','') ELSE d#>>'{}' END AS day_text) x
 WHERE se.tenant_id=t AND se.id=s AND o.kind=k AND t='tuibile' AND s='SES_46f5567c897d42a181d6'
 AND x.day_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 AND (o.available_dates IS NULL OR o.available_dates='[]'::jsonb OR (jsonb_typeof(o.available_dates)='array' AND o.available_dates ? x.day_text));
$f$;
REVOKE ALL ON FUNCTION public.coser_native_allowed_dates(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_available_settings(p_t text,p_s text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('availability',coalesce(jsonb_object_agg(kind,to_jsonb(public.coser_native_allowed_dates(p_t,p_s,kind))),'{}'::jsonb))
 FROM public.coser_event_option WHERE (tenant_id,session_id)=(p_t,p_s) AND p_t='tuibile' AND p_s='SES_46f5567c897d42a181d6'
 AND kind IN ('solo','duo','talent','debut','photographer');
$f$;
REVOKE ALL ON FUNCTION public.coser_native_available_settings(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_available_settings(text,text) TO service_role;
CREATE FUNCTION public.coser_register_native_event_dates(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,p_availability jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE key text; selected text[]; m jsonb; result jsonb; normalized jsonb:='{}'::jsonb; r uuid; stored text[]; photo text[];
 existing uuid; expected_count int;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_m IS NULL OR p_req IS NULL
 OR jsonb_typeof(p_entries) IS DISTINCT FROM 'object' OR p_entries='{}'::jsonb OR jsonb_typeof(p_availability) IS DISTINCT FROM 'object'
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_entries) k WHERE NOT p_availability?k)
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_availability) k WHERE NOT p_entries?k OR k NOT IN ('solo','duo','talent','debut','photographer'))
 THEN RETURN jsonb_build_object('ok',false,'code','invalid-availability'); END IF;
 -- Same lock ordering as canonical intake. The configuration and selected dates are frozen through insertion.
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 PERFORM 1 FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 PERFORM 1 FROM public.coser_event_option WHERE (tenant_id,session_id)=(p_t,p_s) ORDER BY kind FOR SHARE;
 SELECT receipt_id INTO existing FROM public.coser_native_core_receipts WHERE (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req);
 FOR key IN SELECT jsonb_object_keys(p_entries) LOOP
   IF jsonb_typeof(p_availability->key) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'code','invalid-availability'); END IF;
   IF jsonb_array_length(p_availability->key) NOT BETWEEN 1 AND 31 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_availability->key) x
   WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
   THEN RETURN jsonb_build_object('ok',false,'code','invalid-availability'); END IF;
   SELECT array_agg(DISTINCT x ORDER BY x) INTO selected FROM jsonb_array_elements_text(p_availability->key) x;
   IF cardinality(selected)<>jsonb_array_length(p_availability->key) OR (existing IS NULL AND NOT selected<@public.coser_native_allowed_dates(p_t,p_s,key))
   THEN RETURN jsonb_build_object('ok',false,'code','invalid-availability'); END IF;
   normalized:=normalized||jsonb_build_object(key,to_jsonb(selected));
 END LOOP;
 result:=public.coser_register_native_event(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision);
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
 r:=(result->>'receipt')::uuid;
 FOR m IN SELECT value FROM jsonb_array_elements(result->'registrations') LOOP
   key:=m->>'kind';
   SELECT array_agg(x ORDER BY x) INTO selected FROM jsonb_array_elements_text(normalized->key) x;
   IF result->>'replayed'='true' THEN
     SELECT a.availability INTO stored FROM public.coser_native_availability a WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,m->>'registrationId');
     -- Old native history is not retroactively patched. Different availability is never silently accepted.
     IF NOT FOUND OR stored IS DISTINCT FROM selected THEN RETURN jsonb_build_object('ok',false,'code','retry_mismatch'); END IF;
   ELSE
     IF key='photographer' THEN
       SELECT array_agg(DISTINCT x ORDER BY x) INTO photo FROM public.coser_entry e
       JOIN public.coser_wire_staged_show sh ON (sh.t,sh.s,sh.m,sh.request_id,sh.kind,sh.ref)=(e.tenant_id,e.session_id,e.member_id,p_req,e.kind,e.protected_ref)
       CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(sh.payload->'availability')='array' THEN sh.payload->'availability' ELSE '[]'::jsonb END) x
       WHERE (e.tenant_id,e.session_id,e.receipt_id,e.member_id,e.kind)=(p_t,p_s,r,p_m,key);
       IF photo IS DISTINCT FROM selected THEN RAISE EXCEPTION 'photographer availability mismatch'; END IF;
     END IF;
     INSERT INTO public.coser_native_availability(tenant_id,session_id,registration_id,availability)
     VALUES(p_t,p_s,m->>'registrationId',selected);
   END IF;
 END LOOP;
 SELECT count(*) INTO expected_count FROM public.coser_native_availability a JOIN public.registrations nr ON (nr.tenant_id,nr.session_id,nr.id)=(a.tenant_id,a.session_id,a.registration_id)
 WHERE (nr.tenant_id,nr.session_id,nr.coser_native_core_receipt_id)=(p_t,p_s,r);
 IF expected_count<>jsonb_array_length(result->'registrations') THEN RAISE EXCEPTION 'availability mapping incomplete'; END IF;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION public.coser_register_native_event_dates(text,text,text,uuid,text,jsonb,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_register_native_event_dates(text,text,text,uuid,text,jsonb,uuid,jsonb) TO service_role;
-- The original RPC remains internal to the wrapper only. A stale client cannot bypass availability.
REVOKE EXECUTE ON FUNCTION public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_assign_date(p_t text,p_s text,p_r uuid,p_k text,p_expected text,p_date text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE e public.coser_entry%rowtype; a public.coser_native_availability%rowtype;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_r IS NULL
 OR p_k NOT IN ('solo','duo','talent','debut') OR nullif(trim(p_actor),'') IS NULL OR length(p_actor)>200
 THEN RETURN jsonb_build_object('ok',false,'code','scope'); END IF;
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 PERFORM 1 FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_option WHERE (tenant_id,session_id,kind)=(p_t,p_s,p_k) FOR SHARE;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,p_k) FOR UPDATE;
 IF NOT FOUND OR e.status<>'accepted' THEN RETURN jsonb_build_object('ok',false,'code','not-accepted'); END IF;
 SELECT av.* INTO a FROM public.coser_native_availability av JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(av.tenant_id,av.session_id,av.registration_id)
 WHERE (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,e.contest_native_reg_id,p_r,p_k) FOR UPDATE OF av;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','availability-missing'); END IF;
 IF a.assigned_date IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('ok',false,'code','stale'); END IF;
 IF p_date IS NOT NULL AND (NOT p_date=ANY(a.availability) OR NOT p_date=ANY(public.coser_native_allowed_dates(p_t,p_s,p_k)))
 THEN RETURN jsonb_build_object('ok',false,'code','invalid-date'); END IF;
 IF p_date IS NOT DISTINCT FROM a.assigned_date THEN RETURN jsonb_build_object('ok',true,'assignedDate',p_date,'replayed',true); END IF;
 IF e.checked_in_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','attendance-exists'); END IF;
 UPDATE public.coser_native_availability SET assigned_date=p_date,assigned_actor=p_actor,assigned_at=clock_timestamp()
 WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,a.registration_id);
 RETURN jsonb_build_object('ok',true,'assignedDate',p_date);
END $f$;
REVOKE ALL ON FUNCTION public.coser_native_assign_date(text,text,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_assign_date(text,text,uuid,text,text,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.coser_native_staff_roster(p_t text,p_s text,p_onsite boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; item jsonb; mapped text; dates text[]; assigned text; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' THEN RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_staff_roster(p_t,p_s,p_onsite);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind')
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   IF mapped IS NOT NULL THEN
      SELECT a.availability,a.assigned_date INTO dates,assigned FROM public.coser_native_availability a
      WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,mapped);
      item:=item||jsonb_build_object('registrationId',mapped);
      IF FOUND THEN item:=item||jsonb_build_object('availability',dates,'assignedDate',assigned); END IF;
   END IF;
   output:=output||jsonb_build_array(item);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
CREATE OR REPLACE FUNCTION public.coser_native_read_mine(t text,s text,m text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p_t ALIAS FOR $1; p_s ALIAS FOR $2; p_m ALIAS FOR $3; result jsonb; item jsonb; mapped text; dates text[]; assigned text; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR nullif(trim(p_m),'') IS NULL THEN
 RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_read_mine(p_t,p_s,p_m);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind',p_m)
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   IF mapped IS NOT NULL THEN
      SELECT a.availability,a.assigned_date INTO dates,assigned FROM public.coser_native_availability a
      WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,mapped);
      item:=item||jsonb_build_object('registrationId',mapped);
      IF FOUND THEN item:=item||jsonb_build_object('availability',dates,'assignedDate',assigned); END IF;
   END IF;
   output:=output||jsonb_build_array(item);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_staff_roster(text,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.coser_native_read_mine(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_staff_roster(text,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.coser_native_read_mine(text,text,text) TO service_role;



COMMIT;
