-- ISOLATED CANDIDATE. Verify actual table type/constraints, especially any existing 1..3 CHECK.
-- This migration deliberately refuses dirty/ambiguous data and never updates existing rows.
BEGIN;
DO $$
BEGIN
 IF to_regclass('public.tenant_agreement_templates') IS NULL THEN RAISE EXCEPTION 'template table absent'; END IF;
 IF EXISTS (SELECT 1 FROM public.tenant_agreement_templates WHERE slot_no IS NOT NULL GROUP BY tenant_id,slot_no HAVING count(*)>1) THEN RAISE EXCEPTION 'duplicate legacy slots; review explicitly'; END IF;
 IF EXISTS (SELECT 1 FROM public.tenant_agreement_templates WHERE btrim(coalesce(version,''))<>'' GROUP BY tenant_id,btrim(version) HAVING count(*)>1) THEN RAISE EXCEPTION 'duplicate legacy versions; review explicitly'; END IF;
 IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.tenant_agreement_templates'::regclass AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%slot_no%') THEN RAISE EXCEPTION 'legacy slot CHECK requires separately reviewed schema migration'; END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_agreement_templates_slot_unique_v2 ON public.tenant_agreement_templates(tenant_id,slot_no) WHERE slot_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_agreement_templates_version_unique_v2 ON public.tenant_agreement_templates(tenant_id,(btrim(version))) WHERE btrim(coalesce(version,''))<>'';
CREATE OR REPLACE FUNCTION public.create_agreement_template_v2(p_tenant text,p_id text,p_label text,p_title text,p_version text,p_content text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE existing public.tenant_agreement_templates%ROWTYPE;
slot integer;
BEGIN
 IF coalesce(btrim(p_tenant),'')='' OR coalesce(btrim(p_id),'')='' OR coalesce(btrim(p_label),'')='' OR char_length(p_label)>100 OR coalesce(btrim(p_title),'')='' OR char_length(p_title)>200 OR coalesce(btrim(p_version),'')='' OR p_version<>btrim(p_version) OR char_length(p_version)>100 OR coalesce(btrim(p_content),'')='' OR char_length(p_content)>100000 THEN RAISE EXCEPTION 'invalid template fields'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('agreement-template-v2:'||p_tenant,0));
 SELECT * INTO existing FROM public.tenant_agreement_templates WHERE tenant_id=p_tenant AND btrim(version)=p_version;
 IF FOUND THEN
  IF existing.slot_no>3 AND existing.label=p_label AND existing.title=p_title AND existing.content=p_content THEN RETURN jsonb_build_object('ok',true,'slot_no',existing.slot_no); END IF;
  RAISE EXCEPTION 'version already exists';
 END IF;
 SELECT greatest(3,coalesce(max(slot_no),0))+1 INTO slot FROM public.tenant_agreement_templates WHERE tenant_id=p_tenant;
 IF slot>10000 THEN RAISE EXCEPTION 'template allocation safety limit'; END IF;
 INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,label,title,version,content,created_at,updated_at)
 VALUES(p_id,p_tenant,slot,p_label,p_title,p_version,p_content,now(),now());
 RETURN jsonb_build_object('ok',true,'slot_no',slot);
END $$;
REVOKE ALL ON FUNCTION public.create_agreement_template_v2(text,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_agreement_template_v2(text,text,text,text,text,text) TO service_role;
COMMIT;

