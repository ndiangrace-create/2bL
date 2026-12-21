#!/usr/bin/env bash
# Manual local review only. Never connects to a deployed database or runs publisher cron.
set -euo pipefail
smoke=0
packaged=0
verify_only=0
for arg in "$@"; do
  case "$arg" in
    --smoke) [[ "$smoke" == 0 ]] || exit 2; smoke=1;;
    --packaged) [[ "$packaged" == 0 ]] || exit 2; packaged=1;;
    --verify-only) [[ "$verify_only" == 0 ]] || exit 2; verify_only=1;;
    *) echo "Usage: bash friendly-alliance/run-local-review.sh [--packaged] [--smoke] [--verify-only]" >&2; exit 2;;
  esac
done
if [[ "$verify_only" == 1 && ( "$packaged" != 1 || "$smoke" == 1 ) ]]; then
  echo "--verify-only requires --packaged and cannot use --smoke" >&2; exit 2
fi
command -v node >/dev/null
node -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)'
if [[ "$packaged" == 1 ]]; then
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  cd "$root"
  # Explicit packaged mode accepts only the CI archive layout, without Git history.
  [[ -f REVIEW-BUNDLE.txt && -f worker.js && -f reviewed-main/worker.js && -f reviewed-integrated-main/admin.html ]]
  grep -qx 'NOT DEPLOYABLE - SYNTHETIC DATA ONLY' REVIEW-BUNDLE.txt
  grep -qx 'worker-main=a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c' REVIEW-BUNDLE.txt
  grep -qx 'static-main=d2f7e1425161dcfbe5232999040b4aa242c35f04' REVIEW-BUNDLE.txt
  grep -Eq '^feature=[a-f0-9]{40}$' REVIEW-BUNDLE.txt
  feature="$(sed -n 's/^feature=//p' REVIEW-BUNDLE.txt)"
  [[ "$feature" =~ ^[a-f0-9]{40}$ ]]
  node friendly-alliance/verify-local-review-package.mjs verify "$root"
  [[ "$verify_only" == 0 ]] || exit 0
else
  root="$(git rev-parse --show-toplevel)"
  cd "$root"
  feature="$(git rev-parse HEAD)"
  git merge-base --is-ancestor f57289cf8733b374be13a80170293f65fc0d5c54 "$feature"
fi
command -v docker >/dev/null
# Never use a remote Docker daemon for a loopback-only review.
if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
  docker_host="$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}')"
else
  docker_host="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
fi
case "$docker_host" in unix://*|npipe://*) ;; *) echo "Local Docker daemon required" >&2; exit 1;; esac
tmp="$(mktemp -d)"
net=""
pg=""
rest=""
photoPg=""
photoApi=""
cleanup(){
  if [[ -n "$photoApi" ]]; then docker rm -fv "$photoApi" >/dev/null 2>&1 || true; fi
  if [[ -n "$photoPg" ]]; then docker rm -fv "$photoPg" >/dev/null 2>&1 || true; fi
  if [[ -n "$rest" ]]; then docker rm -fv "$rest" >/dev/null 2>&1 || true; fi
  if [[ -n "$pg" ]]; then docker rm -fv "$pg" >/dev/null 2>&1 || true; fi
  if [[ -n "$net" ]]; then docker network rm "$net" >/dev/null 2>&1 || true; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Recreate clean, pinned checkouts without altering the user's working tree.
if [[ "$packaged" == 1 ]]; then
  # Copy only the verified archive layout, then verify the actual execution copy.
  tar -cf - worker.js friendly-alliance reviewed-main reviewed-integrated-main REVIEW-BUNDLE.txt START-HERE.txt REVIEW-SHA256.json | tar -xf - -C "$tmp"
  node "$tmp/friendly-alliance/verify-local-review-package.mjs" verify "$tmp"
else
  git archive "$feature" | tar -x -C "$tmp"
  mkdir "$tmp/reviewed-main" "$tmp/reviewed-integrated-main"
  git archive a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c | tar -x -C "$tmp/reviewed-main"
  git archive d2f7e1425161dcfbe5232999040b4aa242c35f04 | tar -x -C "$tmp/reviewed-integrated-main"
fi
cd "$tmp/friendly-alliance"
npm ci --ignore-scripts --no-audit --no-fund
npm run build:map-assets
npx --no-install playwright install chromium
cd "$tmp"
# Unique disposable Docker network, no published PostgreSQL port, PostgREST loopback only.
net="$(docker network create --label com.2bl.local-review=true "2bl-review-$(basename "$tmp")")"
pg="$(docker run -d --label com.2bl.local-review=true --network "$net" --network-alias pg -e POSTGRES_PASSWORD=isolated-test-only -e POSTGRES_DB=alliance_isolated postgres:16)"
ready=false
for i in {1..60}; do
 # The official PostgreSQL image starts a temporary socket-only server during init.
 # Require an authenticated TCP query against the final server, not that temporary socket.
 if docker exec -e PGPASSWORD=isolated-test-only "$pg" psql -h 127.0.0.1 -X -w -At -U postgres -d alliance_isolated -c 'select 1' 2>/dev/null | grep -qx '1'; then ready=true; break; fi
 sleep 1
done
[[ "$ready" == true ]] || { echo "Disposable PostgreSQL not ready" >&2; exit 1; }
apply(){ docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U postgres -d alliance_isolated < "$1"; }
apply friendly-alliance/test-fixtures/postgrest-baseline.sql
for f in ai_social_scheduler.sql 20260819210736_add_threads_social_scheduler.sql 20260820183000_social_scheduler_destinations_references.sql; do
 apply "reviewed-main/supabase/$f"
done
apply friendly-alliance/releases/friendly-store-intake.atomic.sql
apply friendly-alliance/releases/venue-photo-link.atomic.sql
node friendly-alliance/build-shared-sql-candidate.mjs "$tmp/alliance-additive.sql"
apply "$tmp/alliance-additive.sql"
rest="$(docker run -d --label com.2bl.local-review=true --network "$net" -p 127.0.0.1:53000:3000 \
 -e PGRST_DB_URI=postgres://authenticator:isolated-test-only@pg:5432/alliance_isolated \
 -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
 -e PGRST_SERVER_HOST=0.0.0.0 -e PGRST_SERVER_PORT=3000 \
 -e PGRST_JWT_SECRET=isolated-postgrest-test-secret-not-production postgrest/postgrest:v12.2.3)"
# Abort if Docker did not actually bind the port; do not talk to another process.
[[ "$(docker port "$rest" 3000/tcp)" == "127.0.0.1:53000" ]]
# Same private Storage API version and file backend as the successful real HTTP CI.
# Independent disposable DB, no published database port, no host storage mount.
photoPg="$(docker run -d --label com.2bl.local-review=true --network "$net" --network-alias photo-db -e POSTGRES_PASSWORD=isolated-photo-only postgres:16)"
photoReady=false
for i in {1..60}; do
 if docker exec -e PGPASSWORD=isolated-photo-only "$photoPg" psql -h 127.0.0.1 -X -w -At -U postgres -d postgres -c 'select 1' 2>/dev/null | grep -qx '1'; then photoReady=true; break; fi
 sleep 1
done
[[ "$photoReady" == true ]] || { echo "Disposable photo PostgreSQL not ready" >&2; exit 1; }
photoApi="$(docker run -d --label com.2bl.local-review=true --network "$net" \
 -p 127.0.0.1:53002:5000 \
 -e DATABASE_URL=postgres://postgres:isolated-photo-only@photo-db:5432/postgres \
 -e DB_INSTALL_ROLES=true \
 -e AUTH_JWT_SECRET=isolated-postgrest-test-secret-not-production \
 -e PGRST_JWT_SECRET=isolated-postgrest-test-secret-not-production \
 -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/storage \
 -e GLOBAL_S3_BUCKET=isolated-photo-bucket -e REGION=local \
 -e TENANT_ID=isolated -e FILE_SIZE_LIMIT=2000000 supabase/storage-api:v1.29.0)"
[[ "$(docker port "$photoApi" 5000/tcp)" == "127.0.0.1:53002" ]]
POSTGREST_REVIEW_FEATURE="$feature" ALLIANCE_REAL_STORAGE_TEST=1 TEST_DB_CONTAINER="$pg" POSTGREST_BROWSER_MAIN="$tmp/reviewed-integrated-main" POSTGREST_REVIEW_MODE=1 POSTGREST_REVIEW_SMOKE="$smoke" \
 node --test --test-concurrency=1 friendly-alliance/postgrest-integration.test.mjs
