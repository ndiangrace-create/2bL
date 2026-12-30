#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# This script is only for a clean isolated test checkout. It neither deploys nor connects to production.
ROOT="$(git rev-parse --show-toplevel)"
BACKEND="$ROOT/agreement-signing-candidate/phase2-unverified"
mkdir -p generated/frontend
cd generated
git cat-file -p e89e5f40a673c6e09b522987969c29d68d148e16 > admin.pr152-baseline.html
git show 418adab925e0dfcbca2bd2c72fce447c791a3dcb:qa/coser-full-export-20261230/coser_full_export_secure_candidate/handoff/admin.patch > root-admin.patch
test "$(git hash-object root-admin.patch)" = 5a5b713058110c21c4a25a467c70354e16e7723a
cp admin.pr152-baseline.html admin.root418adab.html
patch --batch admin.root418adab.html root-admin.patch
node ../patch-admin-signing-query.mjs admin.root418adab.html admin.roster-candidate.html
for f in agreement-signing.mjs agreement-signing-adapter.js patch_agreement_frontend.mjs; do
  git show 8e75a88b59fc3a98347a65a31614efc3024fc4bf:qa/agreement-signing-browser-pr152/"$f" > frontend/"$f"
done
git cat-file -p ab1b11267558c1582177becd2a99b4078e685d7b > frontend/index.pr152-baseline.html
node frontend/patch_agreement_frontend.mjs frontend/index.pr152-baseline.html frontend/index.signature-pr152-candidate.html
cd ..
npm install --ignore-scripts
mkdir -p "$BACKEND/node_modules/@electric-sql"
if [ ! -e "$BACKEND/node_modules/@electric-sql/pglite" ]; then ln -s "$PWD/node_modules/@electric-sql/pglite" "$BACKEND/node_modules/@electric-sql/pglite"; fi
for WIDTH in 390 1280; do
  BACKEND_DIR="$BACKEND" ADMIN_INDEX="$PWD/generated/admin.roster-candidate.html" FRONTEND_INDEX="$PWD/generated/frontend/index.signature-pr152-candidate.html" WIDTH="$WIDTH" node roster-browser.test.mjs
done
