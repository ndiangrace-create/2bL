# Final combined frontend/admin preservation archive — QA only

This archival branch does not modify the production paths. The root repository main remains untouched. These two exact complete candidates already combine the previously reviewed electronic signing, invite/Mine, roster printing, Coser complete export, dynamic templates and scoped food-safety overlay. Their imported candidate modules are stored beside admin.html for provenance. Do not copy this directory into production or deploy from it.

At the time of QA, the GitHub main index/admin were exactly the prior PR152 baseline (index ab1b1126…, admin e89e5f40…), with the known live-safe duplicate cleanup and gallery thumbnail UI. Parent read-only production metadata indicated a newer active Worker bfa85f5b…; the current checked-in Worker may not match active source. This QA independently confirms front/admin repo source only, not active Worker source.

## Reproduce preservation and browser tests

In a clean isolated checkout, use this directory:
1. Retrieve exact main baseline from repository history: git cat-file -p ab1b11267558c1582177becd2a99b4078e685d7b > baseline-index.html and git cat-file -p e89e5f40a673c6e09b522987969c29d68d148e16 > baseline-admin.html.
2. Run python verify-preserved.py baseline-index.html baseline-admin.html index.html admin.html.
3. Node 24, npm install --ignore-scripts then node test-safe-member-cleanup.cjs, node test-gallery.cjs, node test-native-registration-parity.cjs. For preinstalled dependencies, use PLAYWRIGHT_MODULE and CHROMIUM_MODULE absolute paths. Test scripts assert exact candidates (gallery check also in static audit) and intercept all browser requests. No externally routed writes. Cleanup stub modifies ONLY a local synthetic array and checks stale confirmation, protected histories, account choices and authority; real active Worker cleanup behavior is not independently proven by this UI test.

Native ordinary registration parity opens real guest form in main and final candidate on two widths, then same synthetic login, same complete submission; both captured JSON requests identical and success fixture returns one registration each. Candidate keeps scope-specific food addition absent outside four configured sessions. Baseline may show prior known stopLogoHold preboot error; final must have none.

Static verification shows exact unchanged cleanup/member render, ordinary admin manual registration, gallery CSS/markup/binding/hero, and native register payload and duplicate precheck except explicit guarded four-session food addition. The new admin transport query option is only used by three signing endpoints; original cleanup action payload remains unchanged.

Existing combined branch QA suites were re-run from the original workspace against identical complete index/admin hashes; all passed including scoped food validation and guest recovery, prior public Coser details and rule/price/photographer/duo flows. Their lineage and remaining release gates are in manifest.json and root checkpoint. This is not a verified production migration, mail provider, live permissions or credentials setup. Do not deploy without final active Worker/source compatibility review, backup/rollback, and explicit authorization.
