# 2026-12-30 19:54 actual isolated browser full export E2E

From qa/coser-full-export-20261230. Use exact original admin blob e89e5f40a673c6e09b522987969c29d68d148e16 (PR152 baseline), apply coser_full_export_secure_candidate/handoff/admin.patch to a copy and place resulting admin.html in coser_signing_combined_candidate/. Expected generated admin blob 7bd46b5ae7eb5fd6c8012d19dd14bda82b032b25. Existing sibling modules required. Install @electric-sql/pglite@0.6.4 under coser_export_browser_e2e; Playwright, openpyxl and Chromium (CHROMIUM_BIN env if not /tmp/chromium). Execute both server and test inside same process/namespace:

```bash
rm -f coser_export_browser_e2e/port.txt
node coser_export_browser_e2e/server.mjs >coser_export_browser_e2e/server.log 2>&1 & pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..40}; do [ -s coser_export_browser_e2e/port.txt ] && break; sleep .3; done
python coser_export_browser_e2e/browser_e2e.py
```

Actual observed: 1280px platform super-admin + 390px organizer-owner session card clicked Download. All browser requests intercepted; only secure full export action relayed via actual HTTP to local Worker wrapper, with PGlite SQL snapshot and real AES-GCM decryption. Both 7-sheet XLSX actively downloaded/opened with openpyxl, master 59+ columns, six entries/all five kinds, dual players in same row, legacy missing values explicitly marked, no forbidden fields. HTTP denied coordinator, cross-session, and foreign origin; two SQL snapshots, four authorization checks. Other admin API calls intentionally fixture responses. No production network, no actual admin login, no customer data, no deployment; active Worker code/config, real authorization+mail, schema and rollback remain release gates.
