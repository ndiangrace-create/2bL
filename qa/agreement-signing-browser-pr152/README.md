# Isolated 2BL PR152 browser-to-phase2 signing integration

NOT A DEPLOYMENT. Do not apply migrations to production, turn on signing on production, or replace live files. The branch is based on the phase2 candidate b74966b19cb83bb387c2c0cf3eeaadec68e60ea1 and adds new QA source only.

## Exact inputs and rerun

- Backend: all 18 SQL/MJS Git blob hashes pinned in browser-backend.test.mjs, from the above commit at agreement-signing-candidate/phase2-unverified.
- Frontend: exact PR152 index blob ab1b11267558c1582177becd2a99b4078e685d7b. The previously isolated candidate was 76b5573cc2d4f23d40994e3cd06221d0d8840b0c. The updated candidate fixes a real early-page cross-tab storage event race by comparing the event key to the existing fixed 2bl_member_token literal, avoiding access to MEMBER_TOKEN_KEY before the legacy script initializes. No other frontend production behavior changed. Generated candidate blob 4025c734129fc771eff791e105c5119db326bf09.
- PGlite 0.6.4, Playwright 1.57.0, Chromium 131.0.1. Node 24.

From a checkout of this QA branch, run in this directory:
```sh
npm install --ignore-scripts
# Only in an isolated checkout; these modules are normally git-ignored or use links.
BACKEND_DIR="$(cd ../../agreement-signing-candidate/phase2-unverified && pwd)"
mkdir -p "$BACKEND_DIR/node_modules/@electric-sql"
ln -s "$PWD/node_modules/@electric-sql/pglite" "$BACKEND_DIR/node_modules/@electric-sql/pglite"
# Obtain the exact PR152 index blob from the verified repo history if not in this checkout.
git cat-file -p ab1b11267558c1582177becd2a99b4078e685d7b > index.pr152-baseline.html
node patch_agreement_frontend.mjs index.pr152-baseline.html index.signature-pr152-candidate.html
for WIDTH in 390 1280; do
  BACKEND_DIR="$BACKEND_DIR" WIDTH="$WIDTH" node browser-backend.test.mjs
done
```
If using independent fixture dependency installations, set PLAYWRIGHT_MODULE, CHROMIUM_MODULE, BACKEND_DIR and FRONTEND_INDEX to their absolute paths. A different blob stops the test. The test itself needs no network; dependency installation and source lookup are separate setup tasks.

## Evidence boundaries

The actual phase2 fixture is initialized from its pinned integration test up to, but not including, its scripted signatures. It runs tracked SQL, PGlite and the real Coser receive/native scope helpers. In-memory fake mail sink only. Two localhost-only HTTP listeners emulate the app and transport; only the candidate's API_BASE changes in RAM. A real Chromium browser with web security enabled uses actual POST signing actions through the actual Worker Request/Response adapter. External traffic is blocked; missing non-document assets get 404; no OTP or PII printed, no real email, no real account, no production requests.

The unrelated frontBootstrap, member session and Coser account listing responses are synthetic fixture transport; coserMine descriptor eligibility is derived from the actual Worker scope read for the fixture identity. Native listing calls the real nativeMineHook. The native UI may call its actual renderMyRegs after retrieving its synthetic member records if the legacy login shell is not populated. Actual active-overlay Coser mine wiring, independent invitation issuance/delivery, provider OTP delivery, live five-kind receive SQL, actual admin authorization, current production DB schema and migration remain unverified.

Checks in each width:
- One Coser duo receipt, two scope rows; p1/p2 independent exact roles. Wrong actor and wrong tenant denied, forged submit cannot write.
- Actual OTP input and handwritten pointer strokes using touch (390) or mouse (1280), explicit consent, proof saved. p1 proof leaves p2 unsigned; p2 separately authenticates/signs; distinct proof IDs.
- Update public fixture Coser rule text/version after p1 signs. Both reopen their original immutable agreement and privacy disclosure; no second signing button for saved proof.
- Native REG_OK signature stores exact earlier version even after configured agreement changed; wrong owner denied.
- Separate REG_L1 paper choice persists without electronic consent, signature or verification ID. Re-open clearly differentiates paper pending vs signed; exactly three electronic proof rows plus one paper-only proof.
- Browser exceptions and fixture transport errors must be empty. Synthetic signatures only.
