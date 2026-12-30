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

## 2026-12-30 resumed isolated verification

The repository's protected Coser overlay is `coser-protected-candidate/2bl-coser-native-release/worker-entry.mjs`, not the native worker alone. Baseline receipt `.automation/cloudflare-baseline.json` recorded active version bfa85f5b-480f-4255-801b-1242a9a43c04 in 2026-12-29 audit run 52573385951. No current production verification or deployment is claimed. Live special-group rule snapshots must derive from the **actual persisted group rule/version**, not generic getSessionAgreement fallback. The current overlay deliberately retires previous duo confirmation/mailbox/proof routes.

- `adapter.sql`, `worker-adapter.mjs`: isolated Worker wrapper handles POST only, origin allowlist and exact staging database guard, no-store, purpose-bound HMAC OTP with short TTL/attempt limit and atomic proof consumption, stable pseudonymous signer ID derived with dedicated secret from verified account. Worker test injects only synthetic OTP delivery and actual isolated PostgreSQL RPC. Do not install wrapper in active release until adapter gates below are satisfied.
- `native-link.sql`, `native-link.mjs`: candidate stage before existing new native registration INSERT; trigger attaches immutable scope **in same transaction**. No legacy/bundle-merge updates or fabricated signatures. Explicit `signing-preparation-failed` blocks enabled preparation failure; existing feature-off behavior unchanged. Caller must integrate in existing register/registerBundle just after successful prepare and before claims; on commit only expose scoped descriptor. Existing scopes must be read with authenticated member token (never legacy lookup alone).
- `coser-link.mjs`: prepares distinct scopes using server-compiled Coser participant emails, matching active group version, same team receipt identity. Partner link callback only after actual committed receipt and verified scope. Shared email/minor lacking confirmed guardian verification routes to paper; no duplicate registration or payment. Actual receive RPC transaction, partner opaque-link resolver/outbox, approval checks and production mail adapter are NOT implemented yet.
- `roster.sql`, `roster.mjs`: minimal exact-date roster join with signer state and existing registration number if present. Both duo persons share receipt/registration ID and number, distinct duo-1/duo-2 roles and check-in status. Pages do not split team. No raw signature, contract, phone/email or proof export. Real native/Coser eligible-day reader must reuse established scope and checkin logic; mock is not equivalent to live source.

### Local test reproducibility

Node 24.24.0 and PGlite @electric-sql/pglite 0.6.4, memory-only synthetic schema. Run from this directory with package available (no production credentials):

```bash
node --test service.test.mjs
node postgres.test.mjs
node worker.test.mjs
node native-link.test.mjs
node coser-link.test.mjs
node roster.test.mjs
```

All six tests passed in the isolated environment: actual PostgreSQL migration compile, permissions (anon/authenticated denied, service_role direct writes denied), scope/OTP transaction, one-write replay, export audit, exact disclosure, cross-tenant, native INSERT atomic capture, legacy denied, Coser distinct signer plan, exact date grouped roster. No production DB, client accounts, real mail, or live route tested. No merge. Remaining release gates: actual active Worker and protected receipt SQL revision; real registration/snapshot hooks and exact read-back; direct scope from actual roster and dedicated authorization; test protected partner link challenge with rate limits; data retention approval; staging environment, full frontend integration, authorization and deployment rollback. Do not treat this branch as a production-ready bundle.

### Partner invite follow-up
`invite.sql`, `invite.mjs`, `invite.test.mjs`: actual isolated Postgres tested opaque 256-bit token fragment, private HMAC only, one active invite per scope, account + tenant match and claim existing team registration without inserting a signature. Staged route `agreementSigningInviteClaim` separately tested with synthetic callbacks. Real mail delivery/outbox, Coser transaction bridge, partner fragment integration and live release remain open. No real recipients or deployment.
