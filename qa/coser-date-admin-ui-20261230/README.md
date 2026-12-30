# Exact Coser date management candidate (isolated)

Baseline archive `c2f8cfaf0a93866179f567dfe087f14a3df97959`, admin blob `2fa7c23c8952fa14972bda1b12984757931771c1`; final candidate admin blob `be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95`. Public frontend remains `13c41932fe9ff70605078dcc2c9e61a707be1441`. Backend candidate exact commit `1c53d3bb37dc134c7fc49f4364117ca9c35dfdad` (agreement-signing-candidate/phase2-unverified). These are not deployable production snapshots.

Add the two opt-in controls to the original admin event card. Both feature flags must be explicitly true and the tenant/session must match target. Owner/platform admins assign dates per receipt+kind using optimistic revision; no default or photographer availability inference. Coordinator has arrival-only in original coordinator board, actual backend confirms privileges and exact date/role before every change. Incomplete/unconfirmed roster blocks complete printing. Duo shares one group and sheet with two independent rows, contract status and check-in state. No manual status override or synthetic signature.

## Local reproduction
Node 24+, isolated test with synthetic data only. From repository checkout of this QA archive:
1. Extract original complete admin from baseline Git object `git cat-file blob 2fa7c23c8952fa14972bda1b12984757931771c1 > /tmp/admin.base.html`.
2. Run `node patch-date-admin.mjs /tmp/admin.base.html /tmp/admin.candidate.html`; verify `git hash-object /tmp/admin.candidate.html` equals final blob above.
3. Install dependencies in this QA directory: `npm install --ignore-scripts`. Export exact backend tree at the pinned commit to a separate temporary dir (not production Worker directory); place/symlink the QA node_modules under that backend dir. Configure BACKEND_DIR to it, and ADMIN_INDEX=/tmp/admin.candidate.html. Set ACTUAL_STRUCTURE_DIR to the separately authorized local six-SQL reference directory; the source DDL is private and NOT included in this QA archive. Tests verify exact hashes of all 24 candidate source files and six DDL before execution.
4. `WIDTH=390 node date-browser.test.mjs`, `WIDTH=1280 node date-browser.test.mjs`, `node test-safe-cleanup-regression.cjs`. Browser fixtures intercept or block every external request, use localhost PGlite and synthetic credentials and no real mail. All calls to the signing/date API exercise the actual candidate Worker adapter and fixture SQL.
5. `python3 verify-preserved.py /tmp/admin.base.html /tmp/admin.candidate.html`.

Not verified: active production Worker parity, actual live DB prerequisites/state, real staff/owner account, real electronic signature mail, physical printer, standalone onsite.html for onsite_staff (not changed). This is a development candidate, not authorization to deploy. Never auto-migrate or auto-assign old dates.

