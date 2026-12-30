BEGIN;
CREATE TABLE public.vendor_registration_email_attempts (
 id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 session_id text NOT NULL,
 registration_id text NOT NULL,
 actor_email text NOT NULL,
 recipient text NOT NULL,
 subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 140),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','unknown')),
 provider_id text,
 provider_http_status integer CHECK(provider_http_status BETWEEN 100 AND 599),
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 CHECK ((status = 'accepted') = (provider_id IS NOT NULL)),
 CHECK ((status = 'pending') = (finished_at IS NULL))
);
ALTER TABLE public.vendor_registration_email_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vendor_registration_email_attempts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.vendor_registration_email_attempts TO service_role;
CREATE INDEX vendor_registration_email_attempts_registration_idx
ON public.vendor_registration_email_attempts (tenant_id, session_id, registration_id, created_at DESC);
COMMIT;
