-- Candidate only: use the approved 2BL project, never a shared/public bucket.
-- No anon/authenticated object policies are added. Check existing broad policies separately.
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
COMMIT;
