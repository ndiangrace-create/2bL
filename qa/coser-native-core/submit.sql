-- Isolated candidate only. No historical data migration. Run solely in QA until all integration tests pass.
BEGIN;
ALTER TABLE public.registrations ADD COLUMN coser_native_core_receipt_id uuid,
 ADD COLUMN coser_native_core_kind text,
 ADD CONSTRAINT registrations_coser_native_core_shape CHECK(
 (coser_native_core_receipt_id IS NULL AND coser_native_core_kind IS NULL) OR
 (coser_native_core_receipt_id IS NOT NULL AND coser_native_core_kind IS NOT NULL
  AND tenant_id IS NOT DISTINCT FROM 'tuibile' AND session_id IS NOT DISTINCT FROM 'SES_46f5567c897d42a181d6'
  AND coser_native_core_kind IN ('solo','duo','talent','debut','photographer')
  AND id='REG-COSER-'||replace(coser_native_core_receipt_id::text,'-','')||'-'||coser_native_core_kind)),
 ADD CONSTRAINT registrations_coser_native_core_entry_fk FOREIGN KEY(tenant_id,session_id,coser_native_core_receipt_id,coser_native_core_kind)
 REFERENCES public.coser_entry(tenant_id,session_id,receipt_id,kind);
CREATE UNIQUE INDEX registrations_coser_native_core_entry_unique ON public.registrations
 (tenant_id,session_id,coser_native_core_receipt_id,coser_native_core_kind) WHERE coser_native_core_receipt_id IS NOT NULL;
CREATE TABLE public.coser_native_core_receipts (
 tenant_id text NOT NULL, session_id text NOT NULL, member_id text NOT NULL, request_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'), receipt_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,session_id,member_id,request_id),
 UNIQUE(tenant_id,session_id,receipt_id),
 FOREIGN KEY(tenant_id,session_id,receipt_id,member_id)
   REFERENCES public.coser_receipt(tenant_id,session_id,id,member_id)
);
ALTER TABLE public.coser_native_core_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_core_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.coser_native_core_receipts TO service_role;
CREATE OR REPLACE FUNCTION public.coser_register_native_event(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old public.coser_receipt%rowtype; claim public.coser_native_core_receipts%rowtype;
 result jsonb; r uuid; ent public.coser_entry%rowtype; mem public.members%rowtype;
 native_id text; s_event text; item_count integer:=0; fee integer; v_label text;
 mapping jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6'
 OR p_m IS NULL OR length(p_m) NOT BETWEEN 1 AND 160 OR p_req IS NULL OR p_h IS NULL OR p_h !~ '^[0-9a-f]{64}$'
 OR jsonb_typeof(p_entries) IS DISTINCT FROM 'object' OR p_entries='{}'::jsonb OR (p_entries?'solo' AND p_entries?'duo')
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_entries) k WHERE k NOT IN ('solo','duo','talent','debut','photographer'))
 THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 -- Match the installed priced receive lock order: native settings SHARE before event config UPDATE.
 -- Replays may read a prior committed mapping after intake closes; nested receive alone gates NEW rows.
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','closed'); END IF;
 SELECT * INTO claim FROM public.coser_native_core_receipts
 WHERE (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req);
 SELECT * INTO old FROM public.coser_receipt
 WHERE (tenant_id,session_id,member_id,request_id)=(p_t,p_s,p_m,p_req) FOR UPDATE;
 IF claim.receipt_id IS NOT NULL THEN
   IF old.id IS DISTINCT FROM claim.receipt_id OR old.hmac IS DISTINCT FROM p_h OR claim.request_hash IS DISTINCT FROM p_h
   THEN RETURN jsonb_build_object('ok',false,'code','retry_mismatch'); END IF;
   r:=claim.receipt_id;
 ELSIF old.id IS NOT NULL THEN
   -- Never materialize, charge, or change a historical independent receipt via new submission replay.
   RETURN jsonb_build_object('ok',false,'code','legacy_receipt');
 ELSE
   -- The same verified receipt owner may not keep two active contest divisions; terminal history is retained.
   IF (p_entries?'solo' OR p_entries?'duo') AND EXISTS(SELECT 1 FROM public.coser_entry e
      WHERE (e.tenant_id,e.session_id,e.member_id)=(p_t,p_s,p_m) AND e.status IN ('pending','supplement','accepted')
      AND ((p_entries?'solo' AND e.kind='duo') OR (p_entries?'duo' AND e.kind='solo'))) THEN
      RETURN jsonb_build_object('ok',false,'code','contest-division-conflict'); END IF;
   SELECT * INTO STRICT mem FROM public.members WHERE (tenant_id,member_id)=(p_t,p_m) FOR SHARE;
   IF nullif(trim(mem.email),'') IS NULL OR nullif(trim(mem.phone),'') IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','member-record-unverified'); END IF;
   SELECT event_id INTO STRICT s_event FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
   -- This existing RPC validates references, consent version, scope/capacity, and freezes authoritative contest fees.
   -- All work stays in this same transaction. Any later native insert failure rolls back receipt+entries.
   PERFORM set_config('bl.coser_core_intake',jsonb_build_array(p_t,p_s,p_m,p_req,p_h)::text,true);
   result:=public.coser_priced_receive(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
   IF result->>'replayed'='true' THEN RAISE EXCEPTION 'unexpected legacy receipt replay'; END IF;
   r:=(result->>'receipt')::uuid;
   FOR ent IN SELECT * FROM public.coser_entry WHERE
     (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,r,p_m) ORDER BY kind FOR UPDATE LOOP
     IF NOT (p_entries?ent.kind) OR ent.status<>'pending' OR ent.contest_native_reg_id IS NOT NULL THEN
       RAISE EXCEPTION 'native receipt entry mismatch'; END IF;
     IF ent.kind IN ('solo','duo') THEN
       IF ent.contest_fee_twd IS NULL OR ent.contest_fee_revision IS NULL THEN RAISE EXCEPTION 'frozen contest fee missing'; END IF;
       fee:=ent.contest_fee_twd;
     ELSE fee:=0; END IF;
     v_label:=CASE ent.kind WHEN 'solo' THEN '幻日祭 Coser 全國大賽｜單人組'
       WHEN 'duo' THEN '幻日祭 Coser 全國大賽｜雙人組'
       WHEN 'talent' THEN '幻日祭 Coser 達人秀'
       WHEN 'debut' THEN '幻日祭 Coser 亮相秀'
       ELSE '幻日祭官方攝影師' END;
     native_id:='REG-COSER-'||replace(r::text,'-','')||'-'||ent.kind;
     INSERT INTO public.registrations
       (id,tenant_id,session_id,event_id,email,phone,member_id,name,brand_name,amount,total_amount,paid_amount,
        deposit,stall_count,review_status,payment_status,seat_choice_intent,seat_choice_status,created_at,coser_native_core_receipt_id,coser_native_core_kind)
     VALUES(native_id,p_t,p_s,s_event,mem.email,mem.phone,mem.email,coalesce(nullif(trim(mem.name),''),ent.safe_summary),
       v_label,fee,fee,0,0,0,'待審核',CASE WHEN fee>0 THEN '未繳費' ELSE '免費' END,'none','none',clock_timestamp(),r,ent.kind);
     UPDATE public.coser_entry SET contest_native_reg_id=native_id
       WHERE (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,r,ent.kind);
     item_count:=item_count+1;
   END LOOP;
   IF item_count<>(SELECT count(*) FROM jsonb_object_keys(p_entries)) THEN RAISE EXCEPTION 'incomplete native receipt'; END IF;
   INSERT INTO public.coser_native_core_receipts(tenant_id,session_id,member_id,request_id,request_hash,receipt_id)
   VALUES(p_t,p_s,p_m,p_req,p_h,r);
 END IF;
 -- Replays verify each mapping and never create new charges or rewrite native data.
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'registrationId',n.id) ORDER BY e.kind),'[]'::jsonb)
 INTO mapping FROM public.coser_entry e
 JOIN public.registrations n ON (n.tenant_id,n.session_id,n.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 WHERE (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(p_t,p_s,r,p_m)
 AND n.id='REG-COSER-'||replace(r::text,'-','')||'-'||e.kind
 AND (n.coser_native_core_receipt_id,n.coser_native_core_kind)=(e.receipt_id,e.kind)
 AND p_entries?e.kind
 AND n.total_amount=CASE WHEN e.kind IN ('solo','duo') THEN e.contest_fee_twd ELSE 0 END;
 IF jsonb_array_length(mapping)<>(SELECT count(*) FROM jsonb_object_keys(p_entries)) THEN RAISE EXCEPTION 'native mapping incomplete'; END IF;
 RETURN jsonb_build_object('ok',true,'receipt',r,'registrations',mapping,'contestTotal',(SELECT coalesce(sum(contest_fee_twd),0) FROM public.coser_entry WHERE (tenant_id,session_id,receipt_id,member_id)=(p_t,p_s,r,p_m) AND kind IN ('solo','duo')),'replayed',claim.receipt_id IS NOT NULL);
EXCEPTION WHEN no_data_found THEN RETURN jsonb_build_object('ok',false,'code','native-core-incomplete');
END $$;
REVOKE ALL ON FUNCTION public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid) TO service_role;
COMMIT;
