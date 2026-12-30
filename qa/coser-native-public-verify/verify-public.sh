#!/usr/bin/env bash
set -euo pipefail
dir="$(mktemp -d)"
chmod 700 "$dir"
trap 'rm -rf -- "$dir"' EXIT
declare -A expected=(
  [index.html]=ffbd3dc572bebb0db59e4fb900b54d39eeaa0a9a
  [admin.html]=8170e6f42a1cd77a5890ed69ecf33a77d1a5dbde
  [coser-staff-ui.mjs]=a3700ed882d2b03dfb899e9355cae3ab34c17635
  [coser-export.mjs]=04b2bbc7129d5567203857a7e7822714b12886f0
)
for attempt in $(seq 1 15); do
  verified=1
  for path in index.html admin.html coser-staff-ui.mjs coser-export.mjs; do
    if curl --request GET --fail --silent --show-error --location --compressed --max-time 15 --output "$dir/$path" "https://2b-love.com/$path?release=coser-native-${attempt}"; then
      actual=$(git hash-object "$dir/$path")
      if [[ "$actual" == "${expected[$path]}" ]]; then
        printf 'MATCH %s %s\n' "$path" "$actual"
      else
        printf 'WAIT %s %s\n' "$path" "$actual"
        verified=0
      fi
    else
      printf 'WAIT %s GET failed\n' "$path"
      verified=0
    fi
  done
  if [[ "$verified" == 1 ]]; then
    echo 'PASS exact public four Coser static file hashes'
    exit 0
  fi
  sleep 7
done
echo 'Public four-file release not verified; no state change or email performed.'
exit 1
