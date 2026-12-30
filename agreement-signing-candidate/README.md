# Registration agreement signing: isolated backend candidate

No route is enabled by this branch. Nothing migrates production or backfills prior signers.
The source freeze is the GitHub main worker blob 8e7d23a56a3a33f51d929d5e09b7bb236ca551a3, which
has the legacy register / template actions but not the live specialized Coser submit path.
Identify and attest to both actual deployment source versions before wiring the feature.

## Production gates

1. Keep feature default-off at both UI and worker. Locate exact deployed normal, bundle, cooperation,
   and Coser workflows. Back up, authorize schema, and test rollback in a production-like staging project.
2. A future registration must atomically create immutable server snapshots per participant (not one
   snapshot for the team representative), including the exact shown privacy disclosure and revision.
   Do not construct a signing scope by looking up current template for an already submitted registration.
   For pending drafts, use immutable latest snapshot captured during the final stage before signing.
   Keep fee, payment, seat reservation, approval, and current enrollment behavior unchanged.
3. Give each intended signer their own verified, strict-person-scoped account. Duo-2 and a guardian, if
   applicable, must be separately authorized and verified. Do not infer signer identity from a matching
   phone or delegate signature to the group submitter. Native email-plus-phone matching does not
   prove mailbox possession; require separate re-verification tied to this scope and revision.
   Verify challenge with a limited-use, short-lived, rate-limited mailbox OTP or equivalent. Do not expose or
   log OTP, raw signature, link token, phone, or signed document. Never retry message delivery against customer
   addresses in tests. An unverified or legacy record is not signed. Signing remains explicitly pending if
   interrupted; resume using the same pending registration rather than creating duplicate registrations.
   Digital form acceptance is distinct from optional publicity/image permission. Paper fallback remains visible.
4. Authorize POSTs using authenticated sessions, explicit replay and CSRF protections, request caps, and
   Cache-Control: private, no-store. Treat existing signing availability fields as opt-in, never infer from
   the existence of a checkbox. Use established API/environment controls; reject unverified sessions.
5. Keep protected signature vectors in private tables, not public buckets, browser storage, grid/XLSX
   or diagnostics. Only explicit signature-PDF export privilege can read these records; log exports; retain
   and dispose pursuant to the privacy notice and company policy. Dedicated session onsite roster privilege
   returns only narrow roster data. Verify authorization before any query, cross-tenant and cross-session,
   including platform superadmins' effective scope. Do not embed raw signatures in a roster. Formal signed
   proof PDF and onsite sign-in roster are intentionally distinct.
6. Evidence digest checks internal continuity; it is not a CA-issued or legally certified digital signature.
   Have company approve documentation, paper route, retention, and actual workflow before publishing.
   Confirm ownership and verify complete PDFs via paper samples. Never recreate signatures for existing registrations.

## Unwired API adapter contract

- `agreementSigningRead`: authenticated member, tenant/registrationId/optional role. Read returns canonical
  scope, signer label, title/content/version/revision + separate immutable privacyDisclosure title/content/version,
  consentText, current state, proof metadata and whether step-up verification is required.
- `agreementSigningSubmit`: same scope + revision, request UUID, mode, explicit electronic consent and
  bounded drawing vectors. Scope and authenticated signer must be re-evaluated on read and submit.
  Unknown routes and absent database methods fail closed.
- `agreementSigningChallengeStart` / `agreementSigningChallengeVerify`: not built in this candidate;
  use existing vetted verifiers or send and verify a purpose-bound challenge; proof write atomically
  consumes the verified record. Existing email+phone alone is insufficient.
- `agreementSigningAdminExport`: verified dedicated document export at tenant/session scope, signed only,
  no public URLs or legacy generic staff data permission. Proof fields projected from authenticated API.
  Formal PDF client reads all signed content, privacy disclosure, drawing, name, time and proof ID.
- `agreementSigningOnsiteRoster`: separate exact-session onsite authority and no proofs. Adapter lists
  actual enrollment persons and LEFT JOINs a proof by exact scope + signer role. Includes unsigned,
  legacy and paper without exposing signatures or text. `checkedIn` comes from current check-in source.

Use `node --test agreement-signing-candidate/service.test.mjs` (Node 20+).
SQL candidate is not placed in migrations and must not be applied by unattended workflow.
The SQL commit function expects a pre-created snapshot/verified challenge, serializes writes on the signer
scope, and atomically consumes verification. It does not create scopes, verify email, or provide an adapter.
The export function is only callable by service-role and writes an audit row per requested page. The Worker
is still responsible for authorizing staff before calling it. Use a separately audited data-retention service for deletion;
absence of update/delete grants prevents edits through this feature, not changes by database superusers.
