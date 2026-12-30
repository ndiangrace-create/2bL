
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.coser_event_config(tenant_id text,session_id text,PRIMARY KEY(tenant_id,session_id));
CREATE TABLE public.coser_receipt(tenant_id text,session_id text,id uuid DEFAULT gen_random_uuid(),member_id text,request_id uuid,hmac text,
 PRIMARY KEY(tenant_id,session_id,id),UNIQUE(tenant_id,session_id,id,member_id),UNIQUE(tenant_id,session_id,member_id,request_id));
CREATE TABLE public.coser_entry(tenant_id text,session_id text,receipt_id uuid,kind text,member_id text,status text DEFAULT 'pending',
 safe_summary text,contest_fee_twd integer,contest_fee_revision uuid,contest_native_reg_id text,contest_transfer_request uuid,
 PRIMARY KEY(tenant_id,session_id,receipt_id,kind));
CREATE TABLE public.members(tenant_id text,member_id text,email text,phone text,name text);
CREATE TABLE public.sessions(tenant_id text,id text,event_id text,payment_profile_id text);
CREATE TABLE public.payment_profiles(tenant_id text,id text,is_enabled boolean,is_default boolean,allowed_methods jsonb);
CREATE TABLE public.registrations(id text PRIMARY KEY,tenant_id text,session_id text,event_id text,email text NOT NULL,phone text,member_id text,name text,brand_name text,
 amount numeric,total_amount numeric,paid_amount numeric,deposit numeric,stall_count integer,review_status text,payment_status text,seat_choice_intent text,seat_choice_status text,created_at timestamptz,
 payment_profile_id text,payment_profile_snapshot jsonb,payment_methods_allowed jsonb,payment_snapshot_created_at timestamptz);
CREATE FUNCTION public.coser_priced_receive(t text,s text,m text,rq uuid,h text,entries jsonb,v uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r uuid;k text;BEGIN
INSERT INTO public.coser_receipt(tenant_id,session_id,member_id,request_id,hmac) VALUES(t,s,m,rq,h) RETURNING id INTO r;
FOR k in SELECT jsonb_object_keys(entries) LOOP
 INSERT INTO public.coser_entry(tenant_id,session_id,receipt_id,kind,member_id,safe_summary,contest_fee_twd,contest_fee_revision)
 VALUES(t,s,r,k,m,'synthetic',CASE k WHEN 'solo' THEN 150 WHEN 'duo' THEN 300 ELSE NULL END,CASE WHEN k IN('solo','duo') THEN v ELSE NULL END);
END LOOP;RETURN jsonb_build_object('ok',true,'receipt',r);END $$;
CREATE FUNCTION public.coser_review(t text,s text,r uuid,k text,prev text,nxt text,a text,note text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN UPDATE public.coser_entry SET status=nxt WHERE (tenant_id,session_id,receipt_id,kind)=(t,s,r,k) AND status=prev;
 RETURN jsonb_build_object('ok',FOUND);END $$;
INSERT INTO public.coser_event_config VALUES('tuibile','SES_46f5567c897d42a181d6');
INSERT INTO public.sessions VALUES('tuibile','SES_46f5567c897d42a181d6','fixture-event','P1');
INSERT INTO public.members VALUES('tuibile','MEM_fixture','fixture@example.test','0900000000','Fixture'),('tuibile','MEM_other','other@example.test','0900000001','Fixture other');
INSERT INTO public.payment_profiles VALUES('tuibile','P1',true,true,'{"bank":true}');
