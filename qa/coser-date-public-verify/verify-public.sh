#!/usr/bin/env bash
set -euo pipefail
dir="$(mktemp -d)"
chmod 700 "$dir"
trap 'rm -rf -- "$dir"' EXIT
declare -A expected=(
  [index.html]=cb361bb6e5f748b2311294c0f29bf9fbc4e31313
  [admin.html]=13a9607e78f5d379c2e450757876d7503b09cacb
  [coser-staff-ui.mjs]=57a8d9783d0a4da95e115e7bbef0efe6ab493d74
  [coser-export.mjs]=56ca6432f256d920be092d54b757570a343c8230
)
for attempt in $(seq 1 15); do
  verified=1
  for path in index.html admin.html coser-staff-ui.mjs coser-export.mjs; do
    if curl --request GET --fail --silent --show-error --location --compressed --max-time 15 --output "$dir/$path" "https://2b-love.com/$path?release=coser-dates-${attempt}"; then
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
    if curl --request GET --fail --silent --show-error --location --compressed --max-time 15 --output "$dir/settings.json" "https://2bl-v7.ndiangrace.workers.dev/?action=coserSettings&tenant=tuibile&sessionId=SES_46f5567c897d42a181d6&_t=$(date +%s%N)" && python3 - "$dir/settings.json" <<'PY'
import json,sys
try:
    raw=json.load(open(sys.argv[1],encoding='utf-8'))
    cfg=raw.get('data',raw)
    readiness={k:cfg.get('readiness',{}).get(k) is True for k in ('nativeRegistration','enabled','identity','receive','teamOnce','photoLinks','protectedProofs','dateAvailability')}
    pricing=cfg.get('competitionPricing',{})
    prices={k:pricing.get(k) if type(pricing.get(k)) is int else None for k in ('solo','duo')}
    opened={k:cfg.get(k,{}).get('open') if type(cfg.get(k,{}).get('open')) is bool else None for k in ('solo','duo','talent','debut','photographer')}
    expected=['2027-03-13','2027-03-14']
    dates={k:sorted(cfg.get(k,{}).get('availableDates',[]))==expected for k in opened}
    print(json.dumps({'readiness':readiness,'prices':prices,'open':opened,'availableDatesMatch':dates},separators=(',',':')))
    sys.exit(0 if all(readiness.values()) and prices=={'solo':200,'duo':400} and all(v is False for v in opened.values()) and all(dates.values()) else 1)
except Exception:
    print('WAIT public readiness unavailable or unexpected shape')
    sys.exit(1)
PY
    then
      echo 'PASS exact public four Coser static file hashes and closed-intake canonical readiness'
      exit 0
    fi
    echo 'WAIT public canonical readiness or closed intake not verified'
  fi
  sleep 7
done
echo 'Public four-file release not verified; no state change or email performed.'
exit 1
