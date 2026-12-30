# Signature/date candidate rebased to released food/category interface

Development-only archive. No deployment, production DB, real customer, real mail, or onsite physical printer accessed.

Base main commit dd2b0f0dd189a23054e846b6d0a11e43da45d62c:
- index 865729a055b256414083e5a36bfbbcc2d5e1dd19
- admin f717737cc9614ca237a6464a76face419897260a
- onsite 7b8993c09aca39558d17483f27e96c0f02a1596f

Candidate:
- index 4c9158cccb27b3118632dcb8b98b80199c9c3958
- admin be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95 (byte-identical to already-tested previous admin candidate a42e0895)
- onsite 792615376059338ab3d429747fef449cad2c1102

The candidate preserves the previously verified Coser settings and full export modules from prior complete archive c2f8cfaf0a93866179f567dfe087f14a3df97959; these module candidates are optional separate staged files, not replaced by this rebase. Signature/date flags remain opt-in, default off. The standalone onsite page uses role+session scope and fresh per-day server authorization; passcode sessions have no new feature. No date is inferred from photographer availability. Onsite staff can manage per-person attendance only, not dates, contract PDF exports, or legacy overall check-in state.

## Repro
1. Extract pinned blobs to isolated input directory as names in rebase.py. Run python3 rebase.py INPUT_DIR OUTPUT_DIR. The script preserves live text for the two conflict regions and removes one duplicated proof serialization. All expected output hashes enforced.
2. In a disposable local Node 24+ folder install `playwright@1.57.0 @sparticuz/chromium@131.0.1 @electric-sql/pglite@0.6.4`.
3. Copy 24 backend fixture files under `backend` from exact commit 1c53d3bb37dc134c7fc49f4364117ca9c35dfdad, agreement-signing-candidate/phase2-unverified. The test checks all source pins and uses the separately authorized six local reference DDLs (ACTUAL_STRUCTURE_DIR, not included here). Link test node_modules into backend.
4. Copy previous invitation fixture files into a separate `minebackend` from 005282432dd44b8bcf46128fc17cfb60830cc04e (same phase2 directory), link node_modules. The mine test pins each file. 
5. Set PLAYWRIGHT_MODULE and CHROMIUM_MODULE if installed in nonstandard location (the historical food scripts use environment's absolute Playwright path; use same module path or replace only import with local package require). Run `WIDTH=390 NO_NATIVE_DATES=1 node onsite-browser.test.mjs`, `WIDTH=1280 node onsite-browser.test.mjs`; `BACKEND_DIR=minebackend FRONTEND_INDEX=index.candidate.html WIDTH=390 node mine-browser.test.mjs`, desktop same. Absolute paths recommended because fixtures chdir into backend.
6. `INDEX=index.candidate.html node test-gate-timing.cjs`, guest/category same; `BASELINE_INDEX=liveI FRONTEND_INDEX=index.candidate.html node test-native.cjs` and `test-native-truck.cjs`. These intercept every request and do not contact any production service. Food gate test waits for actual form mount (prior assertion raced hydration); product code unchanged. 
7. Original complete admin tests remain in a42e0895 QA archive. Verification script verifies food/card/payload/footer source regions. 

Caution: even though standalone staff fixture passed, exact production permission gate/source anchoring is a backend deployment prerequisite; never enable without review and separately approved release. No false claim of live signature functionality.
