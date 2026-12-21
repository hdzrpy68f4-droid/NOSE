#!/usr/bin/env bash
# NOSE - did the rotation work? PASS or FAIL per value; never a value on screen.
#
#   bash scripts/verify-rotation.sh before     BEFORE you change anything: the old values must still WORK
#   bash scripts/verify-rotation.sh after      AFTER: the old values must be REFUSED, the kept ones must still work
#   add --explain for the (scrubbed) reason when a check cannot decide
#
# A value already in this terminal's environment is used as it is. A value that
# is not is asked for with a HIDDEN prompt (nothing shows as you paste); press
# Enter to skip it - a skipped check is "not proven", never a pass. Nothing is
# written to a file or a shell variable of yours: the values live in this
# script's own process and are gone when it ends.
#
# The checks are in scripts/verify-rotation.js; read its header for what counts
# as PASS. Close the terminal when you are done.

set +x
set -u
cd "$(dirname "$0")/.." || exit 1

case "${1:-}" in
  before|after) ;;
  *) echo 'usage: bash scripts/verify-rotation.sh before|after [--explain] [--site https://nose-app.com]' >&2; exit 2 ;;
esac
mode=$1

ask() { # NAME, the words for the prompt
  local name=$1 words=$2 value=''
  if [ -n "${!name:-}" ]; then return 0; fi
  if [ -t 0 ]; then
    read -rsp "$words (paste, or press Enter to skip): " value
    echo >&2
    if [ -n "$value" ]; then export "$name=$value"; fi
  fi
  value=''
}

if [ "$mode" = before ]; then
  ask NOSE_DB_ADMIN_URL   'the admin database address (NOSE_DB_ADMIN_URL)'
  ask NETLIFY_AUTH_TOKEN  'the Netlify token (NETLIFY_AUTH_TOKEN)'
else
  ask NOSE_DB_ADMIN_URL   'the OLD admin database address (NOSE_DB_ADMIN_URL)'
  ask NETLIFY_AUTH_TOKEN  'the OLD Netlify token (NETLIFY_AUTH_TOKEN)'
  ask VERIFY_NEW_ADMIN_URL 'the NEW admin database address, from your password manager'
fi
ask NOSE_DB_URL        "the archive address (NOSE_DB_URL), the one the site uses"
ask NOSE_B2B_DB_URL    "the dispensary address (NOSE_B2B_DB_URL), the one the site uses"

exec node scripts/verify-rotation.js "$@"
