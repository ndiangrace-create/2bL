BEGIN;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('registration-food-safety-proofs','registration-food-safety-proofs',false,2097152,ARRAY['image/jpeg','image/png','application/pdf'])
ON CONFLICT (id) DO NOTHING;
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM storage.buckets WHERE id='registration-food-safety-proofs'
  AND public IS FALSE AND file_size_limit=2097152
  AND allowed_mime_types @> ARRAY['image/jpeg','image/png','application/pdf']
  AND cardinality(allowed_mime_types)=3
 ) THEN RAISE EXCEPTION 'Unexpected private proof bucket configuration'; END IF;
END $$;
-- Additional restrictive policy prevents preexisting broad permissive policies
-- from allowing direct client reads/writes. Service role bypasses RLS.
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='food_safety_proofs_exclude_client_access_v1') THEN
  CREATE POLICY food_safety_proofs_exclude_client_access_v1 ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'registration-food-safety-proofs')
  WITH CHECK (bucket_id <> 'registration-food-safety-proofs');
 ELSIF NOT EXISTS (
  SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
   AND policyname='food_safety_proofs_exclude_client_access_v1'
   AND permissive='RESTRICTIVE' AND cmd='ALL'
   AND roles @> ARRAY['anon','authenticated']::name[] AND cardinality(roles)=2
   AND qual='(bucket_id <> ''registration-food-safety-proofs''::text)'
   AND with_check='(bucket_id <> ''registration-food-safety-proofs''::text)'
 ) THEN RAISE EXCEPTION 'Unexpected private proof policy configuration'; END IF;
END $$;
COMMIT;
