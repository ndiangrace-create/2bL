#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(git rev-parse --show-toplevel)"
BACKEND="$ROOT/agreement-signing-candidate/phase2-unverified"
mkdir -p generated
cd generated
for f in agreement-signing.mjs agreement-signing-adapter.js patch_agreement_frontend.mjs; do
  git show 8e75a88b59fc3a98347a65a31614efc3024fc4bf:qa/agreement-signing-browser-pr152/"$f" > "$f"
done
git cat-file -p ab1b11267558c1582177becd2a99b4078e685d7b > index.pr152-baseline.html
node patch_agreement_frontend.mjs index.pr152-baseline.html index.signature-pr152-candidate.html
node ../patch-invite-mine.mjs index.signature-pr152-candidate.html index.invite-mine-candidate-v6.html
cd ..
npm install --ignore-scripts
mkdir -p "$BACKEND/node_modules/@electric-sql"
if [ ! -e "$BACKEND/node_modules/@electric-sql/pglite" ]; then ln -s "$PWD/node_modules/@electric-sql/pglite" "$BACKEND/node_modules/@electric-sql/pglite"; fi
for WIDTH in 390 1280; do
  BACKEND_DIR="$BACKEND" FRONTEND_INDEX="$PWD/generated/index.invite-mine-candidate-v6.html" WIDTH="$WIDTH" node browser-invite-mine.test.mjs
done
