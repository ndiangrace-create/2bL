# Active Worker overlay: private read-only audit and isolated composition only

## Current attestation / hard release gate
Protected GET-only CI observed active version `d8a5458c-9430-49fe-9882-51e57a072f6a` and SHA256 `2f9aadbbbcd1f036d33cbc7dd33dd9a30b007f930b428deb024cff73ecf07627` for the single JS Worker bundle. Raw active bytes have **not** been available to this implementation. No exact-live reviewed full candidate SHA exists yet. This recipe is deliberately fail-closed. If unrelated food or other approved deployment changes the active version/hash, stop and independently obtain/review the new fingerprint; do not override the pin or use an older bundle.

Use only the already authorized, existing protected read-only source path. Do not create a production workflow, deployment, live DB action, or publish raw bundle/DDL. Keep the exact bundle and all patch outputs in ephemeral private work storage; report only hashes, counts and pass/fail. If an observed hash is of a multipart envelope, verify that exact artifact first and each extracted module separately; this recipe expects the verified single JS module, not multipart bytes.

## Pinned tooling and private execution
In a disposable copy of this candidate directory:
```sh
npm install --no-save --package-lock=false acorn@8.15.0
# Syntax/hash/token discovery only; no writes to active source.
node inspect-signing-recipe.mjs discover /private/ephemeral/active.js
```
The discovery script verifies the known active SHA **before** parsing, then reports known market/Coser/pricing/payment literal matches and named owner candidates (hash/offset/count only). Review the actual active source privately via the authorized path to identify the actual safe duplicate-cleanup owner and action anchors and actual Coser owner names/aliases. Owner name equality or RPC literal alone is not proof of correct semantics. Never copy raw source into chat, GitHub, or logs.

Create a private options JSON, e.g.:
```json
{
  "beforeSha":"2f9aadbbbcd1f036d33cbc7dd33dd9a30b007f930b428deb024cff73ecf07627",
  "activeVersion":"d8a5458c-9430-49fe-9882-51e57a072f6a",
  "protectedOwners":["REPLACE_WITH_OBSERVED_ACTUAL_SAFE_CLEANUP_OWNER"],
  "cleanupAnchors":[{"id":"actual-cleanup-dispatch","owner":"REPLACE_WITH_OBSERVED_DISPATCH_OWNER","anchor":"REPLACE_WITH_EXACT_REVIEWED_ACTION_TOKENS","expectedCount":1}],
  "coserOwners":{"handleOwner":"REPLACE_WITH_ACTUAL","nativeBindingsOwner":"REPLACE_WITH_ACTUAL","pricedOwner":"REPLACE_WITH_ACTUAL","wireOwner":"REPLACE_WITH_ACTUAL"}
}
```
These placeholders are not live owner names. Fill from verified source. Protect actual cleanup authorization/dispatch owners, and any other deployed overlay owner that must remain byte-identical. Recipe always preserves existing routePost, verifyMemberSessionToken, loadFreshAdminAuthorization, _authAllowsSession, verifyStaff, verifyPasscode, checkinGuard, hConfirmPayment, hSendPaymentReminder and payment/reminder route anchors from observed prior source if they match actual. If compiled aliases differ, stop; review exact names and semantic anchors. Do not loosen uniqueness checks.

```sh
node inspect-signing-recipe.mjs inspect /private/ephemeral/active.js /private/ephemeral/options.json
# Only if every match is exactly one AND every owner/behavior has been reviewed:
node inspect-signing-recipe.mjs candidate /private/ephemeral/active.js /private/ephemeral/options.json /private/ephemeral/signing-candidate.mjs
# Private review of source diff; record report.afterSha in options.json.
node inspect-signing-recipe.mjs verify-candidate /private/ephemeral/active.js /private/ephemeral/options.json /private/ephemeral/signing-candidate-verified.mjs
```
Candidate output is non-overwrite mode 0600; verify mode requires reviewed afterSha. Report contains only metadata. The complete active recipe requires all native and Coser replacements and retention anchors. Missing or duplicated semantic anchors, different source hash, protected owner/binding change, overlap, parser error or output mismatch aborts; never silently apply native-only recipe to active. Native-only preview is explicitly isolated testing against an older full market candidate, not the complete active source.

`audit-active-bundle.mjs` is the generic private CLI for reviewer-authored exact token manifests when source differs. It is not a substitute for candidate-specific review. `active-bundle-anchor.mjs` matches token semantics inside explicit AST owner, handles whitespace/comment/string quote/declaration shape and explicit reviewed compiler wrappers (`__name`), never fuzzy-renames identifiers or changes const/let/var semantics. Retained anchor exact source hashes and protected function/binding declarations must be unchanged.

## Real candidate-specific edits (known prior source shape)
`signing-overlay-recipe.mjs` contains the actual new overlay edits, not placeholders for native behavior:
- native hRegister: immutable plan after existing registrationAtomicEntry and before existing photo persistence; existing commitRegistrationAtomic call gets optional plan; response only adds verified own descriptor after success.
- hRegisterBundle: plans per new leg only; old merge untouched; explicit per-leg agreementVersion when available; existing save/compensate/finalize/payment calculation and retry unchanged; response map adds exact owner descriptors.
- commitRegistrationAtomic: adds optional plan argument, swaps only actual existing commit_market_registration(args) selected call to commitAtomicNativeSigning. Existing two-attempt lost-response retry, IDs, result validation and old feature-off dispatch unchanged; replay descriptor read failure must not make committed registration fail.
- hGetMyRegs: owner descriptor only for authenticated member token. No token-less customer lookup changes.
- hOnsiteRegs: new private Symbol-only return of already authorized and eligible row/dayOp pairs; public response and existing checkin/payment/date filter unchanged. Signing store carries staffRequest only privately for repeated original authorization, never public result or cursor. New native projection uses actual roster_number.
- Final existing default Worker binding is wrapped additively using reviewed-active-runtime. All old actions go directly through original Worker fetch with unchanged request/env/context, scheduled untouched.
- Coser: two splice anchors in the compiled adapter (after protected staging, before original receipt branch) and nativeTeamOnceBindings (adds callback). The callback mirrors the prior priced binding's original branch; only exact live reviewed branch may activate. No core bypass. Leaves priced/wire/legacy protected branches and old project response intact, adds descriptors only on actual successful receipt. Adult solo uses same-verified-email compiled privatePlayer; old/unknown DOB falls paper, no fabricated age. Coser date operations remain separate additive private tables/permission, not existing overall checked_in_at.

The active bytes must be inspected: current local previous market candidate lacks actual latest duplicate-cleanup and Coser overlay. Prior Coser adapter/native bindings/pricing source anchors were tested independently, not claimed to be exact live module spelling. Actual full active composition cannot be certified until exact bytes and all semantic anchors match.

## Runtime integration and synthetic smoke
Candidate module imports other files in this directory (no parser/Node crypto runtime imports). In private candidate folder create a reviewer-controlled `reviewed-build.mjs` with `export const BL_REVIEWED_BUILD={beforeSha,activeVersion,candidateSha,reviewedCandidateSha,reviewedCoserBridge:true,policy:{...}}` using verified private output SHA. Never derive reviewed provenance from request fields. Candidate policy callbacks require original exact fresh auth/session scope, explicit document-export/date-management/on-site permissions, exact staging DB attestation, fixture origin, and explicit synthetic OTP provider (or omit provider for feature-off smoke). No guessed role mapping; omitted callback closes that capability. Fixture-only runtime guard rejects actual production hosts, non-.invalid customer/staff address, wrong source/reviewed candidate pin and non-synthetic delivery. Do not remove guard to activate production.

Before any later production review, synthetic smoke on privately patched exact active module must set global fetch to a mock that fails any non-fixture origin; compare existing routes' original and candidate responses/request delegation, including duplicate cleanup/payment feature-off. No real credentials, no real customer, no actual receipt/payment/mail. Use disposable local PGlite exact verified DDL fixture for new routes. If building a single bundle from candidate + imports, use reviewed existing build configuration and verify all retained behaviors again; no deployment. Never treat previous market smoke as active smoke.

Evidence already run:
- Node 24.24.0 + Acorn 8.15.0 + actual esbuild 0.25.5 synthetic compiler (optional binary `npm pack @esbuild/linux-x64@0.25.5` then extract in disposable folder): contextual anchors, owner byte retention, quote/whitespace/compiler helper shape, operator distinction, duplicates/overlap/incorrect hashes and protected binding edit rejection. 
- `node strict-active-overlay.test.mjs`: candidate guard, no actual host or non-synthetic auth/OTP, cannot widen origin even with bad callback, feature-off original request/env/context untouched, no-store new routes.
- `node audit-active-bundle.test.mjs`: report only metadata, non-overwrite, deterministic reviewed SHA.
- `node signing-overlay-recipe.fixture.test.mjs`: previous authorized local market candidate SHA ac85b3fdf8bf18e0a7843046395501d223ba25404a421bcb6213d167c7c7471b, actual private composition preview SHA 44413b39c095a6e233ace56fe35fd7c87ab95cf0c65203fcaf42e84f61f23a43, 12 native edits, protected auth/routePost/payment owner unchanged, dynamic-import feature-off smoke with zero network. Prior Coser local anchors pass; full active recipe explicitly fails on absent Coser. Actual active-only tool rejects older SHA.
- `node active-schema-audit.test.mjs`: PGlite 0.6.4, exact eight local MD5-pinned formal definitions, synthetic dependency schema; 11 original functions definitions/ACL and 18 original table columns/constraints/ACL unchanged, 13 new private RLS tables, 20 service-only RPCs, nine private helpers, only two new INSERT triggers. New-only detached paths revoked. Actual native/Coser exact tests pass even after revocation; no raw formal DDL published.
 
## Additive migration review (not authorized to deploy)
Candidate SQL review order: private-proof.sql, adapter.sql, native-link.sql, coser-receive.sql, invite.sql, invite-outbox.sql, mine.sql, roster.sql, active-native-compat.sql, active-coser-compat.sql, active-coser-mail.sql, coser-date-ops.sql, active-only-grants.sql. Preserve existing functions/tables/ACLs. Last script revokes six **new candidate-only** detached/legacy/pre-stage/no-mail RPC grants, retains original market/Coser paid RPCs. Final runner must be reviewed as a controlled additive migration, verify all definitions and preserve disabled feature until full end-to-end; no partial production apply or real provider/customer use. Exact live source and final actual admin date UI integration remain release gates. Food release is independent and must never be overwritten.

## 23:37 food release compatibility pin
Current verified active Worker is d8a5458c-9430-49fe-9882-51e57a072f6a / SHA256 2f9aadbbbcd1f036d33cbc7dd33dd9a30b007f930b428deb024cff73ecf07627. Earlier bfa85f5b / 5c730128 fingerprint is revoked; do not compose against it. Active source bytes still not available. New mandatory protected owners retain the released food-safety, truck dimensions and photo, little-boss category checks, original prepare/atomic metadata mapping, gated staff-private proof retrieval and both cleanup routes. Discovery shows exact owner names/hashes only; inspect must match every mandatory anchor and owner before private composition. Previous older fixture remains only historical evidence. Release refs 6603da08e67f079d5094ad0890eea46b56d45979 and 71db4d41c784c777707e7622561dd3f963af8076. Do not apply old food overlay anew or alter existing four session flags. Never deploy from this recipe.

Re-run latest repin: `node food-release-anchor.test.mjs`, `node strict-active-overlay.test.mjs`, `node active-bundle-anchor.test.mjs` (optional pinned esbuild binary), `ACTIVE_ONLY_GRANTS_TEST=1 node active-native-exact.integration.test.mjs`. These pass with synthetic records and locally authorized MD5-pinned RPCs. Exact active Worker validation execution/compose still unverified until source is privately available; preserving complete helper byte hashes plus reviewed gate anchors is mandatory, not a claim of observed live submission.

## Exact-active nested discovery follow-up
Discovery now returns ownerChain (inner to outer), known call names/count/known literal arguments only, and default export binding identifier. No source or arbitrary literal output. This distinguishes two actual recv owners without fuzzy names. Review both chains, then set coserOwners.wireOwnerParents to the exact nearest named outer chain, and retainedOtherWireParents to an array of the other distinct chain(s). If handle or bindings are duplicated, specify handleOwnerParents/nativeBindingsOwnerParents. Priced owner can similarly use pricedOwnerParents. For example, not actual active names: `{"wireOwner":"recv","wireOwnerParents":["outerA"],"retainedOtherWireParents":[["outerB"]]}`. Both existing wire RPC anchors must remain exact and unique per chain. Do not guess these names from prior optional adapters. Known callSites includes hRegisterBundle -> commitRegistrationAtomic/dbRpc evidence; absence of a direct create_bundle_registrations_atomic literal alone is not proof that bundle is unsupported. Existing native bundle path must remain the original actual helper. Default export identifier is AST-derived, not assumed. Once the known exact read-only discover output is reviewed, run inspect with protectedOwners=["hSafeDuplicateMemberCleanup"] and a cleanup anchor using observed routePost action "adminPreviewSafeMemberCleanup" plus the independent mandatory removal anchor already built into recipe. Full inspect must pass every anchor before candidate. New nested owner synthetic regression, food guard and esbuild AST suite PASS.
