#!/usr/bin/env bash
# Build a source-only manual review archive from pinned Git objects.
# No deployment, credentials, Git history, or independent P0 candidates.
set -euo pipefail
[[ "$#" == 1 ]] || { echo "Usage: $0 /absolute/new-review.tar.gz" >&2; exit 2; }
output="$1"
[[ "$output" == /* && ! -e "$output" ]] || { echo "Provide a new absolute output path" >&2; exit 2; }
cd "$(git rev-parse --show-toplevel)"
feature="$(git rev-parse HEAD)"
git merge-base --is-ancestor f57289cf8733b374be13a80170293f65fc0d5c54 "$feature"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/reviewed-main" "$tmp/reviewed-integrated-main"
# Keep only the module sources, fixtures and test runner used by the local review.
# The isolated P0 candidates, their SQL fixtures, unrelated tests and repo history
# are intentionally excluded. Git archive reads committed bytes, not local files.
files=(worker.js)
while IFS= read -r -d '' path; do
  case "$path" in
    friendly-alliance/p0-*|friendly-alliance/test-fixtures/bundle-rpc-*|friendly-alliance/*.test.*)
      [[ "$path" == friendly-alliance/postgrest-integration.test.mjs ]] || continue;;
  esac
  files+=("$path")
done < <(git ls-tree -r -z --name-only "$feature" -- friendly-alliance)
git archive "$feature" -- "${files[@]}" | tar -x -C "$tmp"
git archive a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c -- worker.js lib/admin-authorization.js supabase/ai_social_scheduler.sql supabase/20260819210736_add_threads_social_scheduler.sql supabase/20260820183000_social_scheduler_destinations_references.sql | tar -x -C "$tmp/reviewed-main"
git archive d2f7e1425161dcfbe5232999040b4aa242c35f04 -- alliance admin.html index.html social.html coser-staff-ui.mjs coser-export.mjs | tar -x -C "$tmp/reviewed-integrated-main"
printf '%s\n' 'NOT DEPLOYABLE - SYNTHETIC DATA ONLY' "feature=$feature" 'worker-main=a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c' 'static-main=d2f7e1425161dcfbe5232999040b4aa242c35f04' > "$tmp/REVIEW-BUNDLE.txt"
test -f "$tmp/friendly-alliance/run-local-review.sh"
test -f "$tmp/friendly-alliance/postgrest-integration.test.mjs"
# The combined Worker is imported from reviewed-main; retain its relative authorization module.
test -s "$tmp/reviewed-main/lib/admin-authorization.js"
test -z "$(find "$tmp" -name 'p0-*' -o -name 'bundle-rpc-*' -o -name '.git' -o -name 'node_modules')"
# Include an immediately visible entry point, not a source-code-only README.
cat > "$tmp/START-HERE.txt" <<'TEXT'
2BL 隔離人工驗收（非正式網站）
解壓縮後先閱讀 friendly-alliance/LOCAL-REVIEW.md。
在桌面 Linux／WSL／macOS 終端機進入此資料夾：
bash friendly-alliance/run-local-review.sh --packaged
需預先安裝本機 Docker、Node.js 22、Chromium 系統依賴；不需要 Git 或 GitHub 登入。
啟動器使用一次性 PostgreSQL、PostgREST 及私人 Storage 容器（需可下載 Docker 映像）。
前置檢查完成後有 45 分鐘人工操作時間；請在到期前下載含版本識別的驗收紀錄。
只使用一次性測試資料與合成照片，不可填真實個資，亦不可複製驗收網址到日常瀏覽器。
不啟動 Docker 的完整性核對：bash friendly-alliance/run-local-review.sh --packaged --verify-only
核對失敗請重新下載完整附件，不要混用其他版本的檔案。
TEXT
node "$tmp/friendly-alliance/verify-local-review-package.mjs" write "$tmp"
node "$tmp/friendly-alliance/verify-local-review-package.mjs" verify "$tmp"
tar -czf "$output" -C "$tmp" .
test -s "$output"
