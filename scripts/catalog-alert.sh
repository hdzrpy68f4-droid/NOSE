#!/usr/bin/env bash
# NOSE - does anything need the operator? Two asks of the live site, both of
# which must come back 200, or this exits 1, so that
# .github/workflows/catalog-status.yml goes red and GitHub sends its email.
# Reads only; no secret.
#
#   1. /.netlify/functions/b2b-status  has a dispensary's catalog stopped
#      arriving, or the hourly reading run? (PARSER-HANDOFF s14, "The
#      scheduled reader")
#   2. /.netlify/functions/ops-status  is an abuse or cap alert pending: the
#      archive's daily cap filled, a dispensary's vote cap filled, a spike of
#      failed sign-ins? (lib/ops-alerts.js)
#
#   bash scripts/catalog-alert.sh https://nose-app.com
#
# A failed ask is tried again twice, CATALOG_ALERT_WAIT seconds apart (30).
#
# Both asks always run, so one red run reports both. The log of a run on a
# public repository is public, so the second message says only that an alert is
# pending, never which: the ops report says which.
#
# ops-status that does not answer 200 or 503 - unreachable, 404 before it is
# deployed, a server error - is red too, as b2b-status always was: a check that
# cannot see is not a clear sign. The price is one false red if the site is
# down at 15:40 UTC, and the red run says plainly that it did not answer.
set -uo pipefail

site=${1:-}
if [ -z "$site" ]; then
  echo 'usage: bash scripts/catalog-alert.sh <site>' >&2
  exit 2
fi
base=${site%/}/.netlify/functions

# ask <function name>: prints the last HTTP code seen, "200" as soon as one is.
ask() {
  local code=000 try
  for try in 1 2 3; do
    code=$(curl -s -o /dev/null --max-time 30 -w '%{http_code}' "$base/$1")
    [ "$code" = 200 ] && break
    [ "$try" = 3 ] || sleep "${CATALOG_ALERT_WAIT:-30}"
  done
  echo "$code"
}

failed=0

code=$(ask b2b-status)
if [ "$code" != 200 ]; then
  failed=1
  if [ "$code" = 503 ]; then
    echo "FAIL  a store's catalog is stale, or the hourly run has stopped (503)"
  else
    echo "FAIL  the status address did not answer as expected ($code)"
  fi
fi

code=$(ask ops-status)
if [ "$code" != 200 ]; then
  failed=1
  if [ "$code" = 503 ]; then
    echo 'FAIL  an abuse or cap alert is pending: check the ops report (503)'
  else
    echo "FAIL  the ops status address did not answer as expected ($code)"
  fi
fi

if [ "$failed" = 0 ]; then
  echo 'catalog-alert clean'
  exit 0
fi
exit 1
