# Isolated agreement admin candidate (not deployed)

Base main 66d934bfb22427387e27bab6407703d88a754c94; production read-back admin.html blob 22145a3092c5d6cb10774ebca1ecf44af9ae9468.

- Per-session one-click attendance print, with date choice only for multi-day sessions. Uses authenticated POST agreementSigningAdminAvailability and agreementSigningOnsiteRoster, exact tenant/session/activityDate and per-record validation. Existing participant display number when known; no fabricated number.
- Same registration/team ID is grouped as one table cell with distinct signer rows and independent checkbox states. Count registrations and persons separately; never split a team across sheets.
- Status reflects actual checkedIn and completed signature only; paper-pending/unsigned remains empty. No signature image/contact data in onsite roster.
- Formal signed documents independently exported with immutable agreement and privacy disclosure, evidence digest, original signature strokes, timestamp; no current template substitution. Compact A4, browser print / save as PDF.
- Feature gate RB_AGREEMENT_SIGNING_ADMIN_ENABLED === true must only be enabled after verified scoped backend integration. The server remains the authorization source.
- Local verification: isolated fixture API, 21 persons incl. 2 teams (19 registrations) on 2 A4 sheets; team at page boundary moved intact. Real Chromium actual full admin HTML tested feature off/on and popup action without production network. Data tests deny wrong scope/date, duplicate proofs, malformed data, partial result, lack of availability. Full signed agreement tests verify every non-whitespace character and original privacy disclosure remains visible. No actual customers/production DB/registration events.

Build: run `python agreement-signing-admin-candidate/patch_admin.py` at repository root. The script creates a separate admin.signature-candidate.html artifact; does not modify admin.html. `node agreement-signing-admin-candidate/test-admin-actions.mjs` verifies the adapter in isolation.

Pending: connect exact production overlay candidate after native and team registration scopes, OTP/mail, backend DB and role verification; test end to end on isolated actual schema. No deployment permitted merely because component tests pass.
