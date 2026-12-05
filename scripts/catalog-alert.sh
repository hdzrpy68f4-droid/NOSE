#!/usr/bin/env bash
# NOSE - has a dispensary's catalog stopped arriving? Asks
# /.netlify/functions/b2b-status and exits 1 unless it answers 200, so that
# .github/workflows/catalog-status.yml goes red and GitHub sends its email.
# PARSER-HANDOFF s14, "The scheduled reader". Reads only; no secret.
#
#   bash scripts/catalog-alert.sh https://nose-app.com
#
# A failed ask is tried again twice, CATALOG_ALERT_WAIT seconds apart (30).
set -uo pipefail

site=${1:-}
if [ -z "$site" ]; then
  echo 'usage: bash scripts/catalog-alert.sh <site>' >&2
  exit 2
fi
url=${site%/}/.netlify/functions/b2b-status

code=000
for try in 1 2 3; do
  code=$(curl -s -o /dev/null --max-time 30 -w '%{http_code}' "$url")
  if [ "$code" = 200 ]; then
    echo 'catalog-alert clean'
    exit 0
  fi
  [ "$try" = 3 ] || sleep "${CATALOG_ALERT_WAIT:-30}"
done
if [ "$code" = 503 ]; then
  echo "FAIL  a store's catalog is stale, or the hourly run has stopped (503)"
else
  echo "FAIL  the status address did not answer as expected ($code)"
fi
exit 1
