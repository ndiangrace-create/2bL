# 2BL Dynamic agreement templates — isolated candidate only

No production file path, workload, credentials or customer data is included. Do not merge or deploy this branch as-is. The existing three rows and their literal user data are not copied into fixtures or changed. The new setting edits by copying to a new version. No delete operation.

## Exact base
Commit: 66d934bfb22427387e27bab6407703d88a754c94
- admin.html blob: 22145a3092c5d6cb10774ebca1ecf44af9ae9468
- worker.js blob: 8e7d23a56a3a33f51d929d5e09b7bb236ca551a3
- lib/admin-authorization.js blob: c2969a7b58a33b55d271fb03326b80019be17796

From repository root, create generated outputs in a distinct local temp directory:
```sh
cd qa/dynamic-agreement-templates
npm install --ignore-scripts --no-audit --no-fund
npm test
node build-candidate.mjs admin ../../admin.html /tmp/2bl-admin-template-candidate.html
node build-candidate.mjs worker ../../worker.js /tmp/2bl-worker-template-candidate.js
node --input-type=module --check < /tmp/2bl-worker-template-candidate.js
```

The exact hash guard refuses newer bases; rebase/review, especially active Worker overlays. No build or deploy script is triggered. The dedicated auth file is a candidate for review, not an overwrite of the main app.

## Verification (2026-12-30, synthetic fixtures)
- Mock handler: preserved original slots 1–3 and created 4–24; denied wrong role / disabled feature / duplicate version.
- Isolated 390px Chromium: copied original slot 2 into version V2.1, verified server list round trip, selected existing agreement unchanged, opened blank create form, no live network.
- PostgreSQL WASM PGlite 0.6.4: ran exact migration SQL and RPC on text IDs, integer slots, timestamped template schema inferred from existing Worker interface. Original 1–3 fields unchanged; 4–24 unique; identical retry idempotent; conflicting version/slot rejected; different tenant isolated; fixture historical snapshot unchanged; RPC executable only by service_role, repeat migration safe. Legacy 1–3 CHECK, duplicate-version and duplicate-slot fixtures each reject and rollback without changing data.
- Admin source candidate built on exact blob; Worker patch anchors checked against fetched source; full Worker generated syntax/integration not yet verified against active deployment.
- Active production schema is NOT verified. Inspect data/catalog read-only before running any migration; migration intentionally stops on existing slot CHECK or duplicates; never automatically drop or alter these. Production slot type/column constraints may differ. The test schema is a faithful interface fixture, not proof actual Supabase schema matches it.

## Release gates
- Exact active admin + Worker snapshot/overlay and real, read-only schema comparison; review old CHECK constraint and historic malformed rows separately.
- Test in separate native database environment before any release; no registration, payment, customer account, or old contract modification.
- Explicit canonical server-side slot+version selection saves title/content/version; ordinary editor writes preserve existing snapshot when the new preservation marker is supplied. Historical signatures are out of scope.
- Create action requires superadmin and tenant-owner authorization, PostgreSQL RPC privileges limited to service_role, and AGREEMENT_TEMPLATE_V2_ENABLED='true' only after reviewed migration. Old management UI's save route is rejected in enabled mode to avoid overwriting existing versions.
- Integrate and test complete application and return to existing scene/session flow. User must explicitly select new version; no bulk reassignment.
