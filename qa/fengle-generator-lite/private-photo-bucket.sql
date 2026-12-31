-- QA candidate only. Separate private image bucket; no production execution here.
BEGIN;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('registration-silent-generator-photos','registration-silent-generator-photos',false,2097152,ARRAY['image/jpeg','image/png'])
ON CONFLICT(id) DO NOTHING;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='registration-silent-generator-photos' AND name=id AND public=false AND file_size_limit=2097152 AND allowed_mime_types=ARRAY['image/jpeg','image/png']::text[])
 THEN RAISE EXCEPTION 'generator photo bucket mismatch'; END IF;
END $$;
-- Restrictive policy means even existing permissive storage policies cannot expose this bucket
-- to unauthenticated or ordinary authenticated clients. Worker service key alone signs review links.
CREATE POLICY "generator_photo_private_deny_direct_clients" ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(bucket_id IS DISTINCT FROM 'registration-silent-generator-photos')
 WITH CHECK(bucket_id IS DISTINCT FROM 'registration-silent-generator-photos');
COMMIT;
