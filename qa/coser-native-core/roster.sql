-- Read-only native mapping projection. Does not expose contact details or private profiles.
BEGIN;
CREATE OR REPLACE FUNCTION public.coser_native_staff_roster(p_t text,p_s text,p_onsite boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; item jsonb; mapped text; output jsonb:='[]'::jsonb;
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
   output:=output||jsonb_build_array(CASE WHEN mapped IS NULL THEN item ELSE item||jsonb_build_object('registrationId',mapped) END);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
CREATE OR REPLACE FUNCTION public.coser_native_read_mine(t text,s text,m text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p_t ALIAS FOR $1; p_s ALIAS FOR $2; p_m ALIAS FOR $3; result jsonb; item jsonb; mapped text; output jsonb:='[]'::jsonb;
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
   output:=output||jsonb_build_array(CASE WHEN mapped IS NULL THEN item ELSE item||jsonb_build_object('registrationId',mapped) END);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_staff_roster(text,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.coser_native_read_mine(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_staff_roster(text,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.coser_native_read_mine(text,text,text) TO service_role;
COMMIT;
